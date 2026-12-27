// Headless, offline Engine Simulator render at a held RPM.
//
//   render <script.mr> <outPrefix> <rpm> <throttle 0..1> <settleSec> <captureSec> <simHz> <inputLowpassHz>
//
// Writes <outPrefix>.s16 (44.1 kHz mono) and <outPrefix>.json. Mirrors what
// EngineSimApplication does (loadEngine/process), minus the UI, and calls the synthesizer
// synchronously instead of on its own thread. Run with the engine-sim checkout as the cwd.
#include "include/constants.h"
#include "include/exhaust_system.h"
#include "include/piston_engine_simulator.h"
#include "include/units.h"
#include "scripting/include/compiler.h"

#include <algorithm>
#include <cstdio>
#include <fstream>
#include <iterator>
#include <string>
#include <unistd.h>
#include <vector>

static std::vector<int16_t> readWav(const std::string &path) {
    std::ifstream f(path, std::ios::binary);
    std::vector<char> b((std::istreambuf_iterator<char>(f)), {});
    if (b.size() < 44 || memcmp(b.data(), "RIFF", 4) || memcmp(b.data() + 8, "WAVE", 4)) {
        fprintf(stderr, "bad wav: %s\n", path.c_str());
        exit(1);
    }
    for (size_t p = 12; p + 8 <= b.size();) {
        uint32_t n;
        memcpy(&n, &b[p + 4], 4);
        if (!memcmp(&b[p], "data", 4)) {
            n = std::min<size_t>(n, b.size() - p - 8);
            std::vector<int16_t> s(n / 2);
            memcpy(s.data(), &b[p + 8], s.size() * 2);
            return s;
        }
        p += 8 + n + (n & 1);
    }
    fprintf(stderr, "no data chunk: %s\n", path.c_str());
    exit(1);
}

int main(int argc, char **argv) {
    if (argc != 9) {
        fprintf(stderr, "usage: see top of render.cpp\n");
        return 2;
    }
    const std::string script = argv[1], out = argv[2];
    const double rpm = atof(argv[3]), throttle = atof(argv[4]);
    const double settle = atof(argv[5]), capture = atof(argv[6]);
    const int simHz = atoi(argv[7]);
    const double lowpass = atof(argv[8]);
    srand(1);

    es_script::Compiler compiler;
    compiler.initialize();
    if (!compiler.compile(piranha::IrPath(script))) {
        fprintf(stderr, "script failed to compile, see error_log.log\n");
        return 1;
    }
    const auto o = compiler.execute();
    Engine *engine = o.engine;
    if (engine == nullptr) {
        fprintf(stderr, "script defined no engine\n");
        return 1;
    }

    // Never engaged (gearbox stays in neutral); the simulator just needs them to exist.
    Vehicle::Parameters vp;
    vp.mass = units::mass(1597, units::kg);
    vp.diffRatio = 3.42;
    vp.tireRadius = units::distance(10, units::inch);
    vp.dragCoefficient = 0.25;
    vp.crossSectionArea = 3.3;
    vp.rollingResistance = 2000.0;
    Vehicle vehicle;
    vehicle.initialize(vp);
    const double gears[] = {1.0};
    Transmission::Parameters tp;
    tp.GearCount = 1;
    tp.GearRatios = gears;
    tp.MaxClutchTorque = units::torque(1000.0, units::ft_lb);
    Transmission transmission;
    transmission.initialize(tp);

    auto *sim = new PistonEngineSimulator;
    sim->initialize(Simulator::Parameters());
    sim->setSimulationFrequency(simHz > 0 ? simHz : (int)engine->getSimulationFrequency());
    sim->loadSimulation(engine, &vehicle, &transmission);
    sim->setFluidSimulationSteps(8);
    engine->calculateDisplacement();

    Synthesizer &synth = sim->synthesizer();
    auto ap = synth.getAudioParameters();
    ap.inputSampleNoise = (float)engine->getInitialJitter();
    ap.airNoise = (float)engine->getInitialNoise();
    ap.dF_F_mix = (float)engine->getInitialHighFrequencyGain();
    ap.levelerTarget = 8000.0f;
    synth.setAudioParameters(ap);
    synth.m_latency = 0;
    // The leveler is an AGC. Let it find a level while settling; it is frozen before capture.
    synth.m_levelingFilter.p_minLevel = 1e-9f;
    synth.m_levelingFilter.p_maxLevel = 1e9f;
    for (int i = 0; i < engine->getExhaustSystemCount(); ++i) {
        ImpulseResponse *r = engine->getExhaustSystem(i)->getImpulseResponse();
        const auto wav = readWav(r->getFilename());
        synth.initializeImpulseResponse(wav.data(), (unsigned)wav.size(), (float)r->getVolume(), i);
        if (lowpass > 0) synth.m_filters[i].antialiasing.setCutoffFrequency(lowpass, 44100.0);
    }

    const double target = units::rpm(rpm), crank = units::rpm(300);
    const double tStarter = 0.7, tRamp = 2.0, tCalibrate = std::max(tRamp + 0.5, settle - 2.0);
    const double perStep = 44100.0 / sim->getSimulationFrequency();
    std::vector<int16_t> chunk(44100), pcm;
    std::vector<double> wraps; // capture-relative sample positions of each 720 degree wrap
    { synth.readAudioOutput(44100, chunk.data()); } // drop the initial silence

    double minGain = 1e30, rpmSum = 0, rpmMin = 1e30, rpmMax = 0, torqueSum = 0;
    long steps = 0, rendered = 0, captureStart = -1, n = 0;
    double last = engine->getOutputCrankshaft()->getCycleAngle();
    engine->getIgnitionModule()->m_enabled = true;
    engine->setSpeedControl(throttle);

    while (true) {
        const double t = steps / (double)sim->getSimulationFrequency();
        if (t >= settle && captureStart < 0) {
            captureStart = rendered;
            synth.m_levelingFilter.p_minLevel = synth.m_levelingFilter.p_maxLevel = (float)minGain;
        }
        if (t >= settle + capture) break;

        sim->m_starterMotor.m_enabled = t < tStarter;
        sim->m_dyno.m_enabled = sim->m_dyno.m_hold = t >= tStarter;
        const double u = std::min(1.0, std::max(0.0, (t - tStarter) / (tRamp - tStarter)));
        sim->m_dyno.m_rotationSpeed = crank + (target - crank) * u;

        sim->startFrame(1 / 60.0);
        while (sim->simulateStep()) {
            ++steps;
            const double a = engine->getOutputCrankshaft()->getCycleAngle();
            if (captureStart >= 0) {
                const double r = engine->getRpm();
                rpmSum += r;
                torqueSum += sim->m_dyno.getTorque();
                rpmMin = std::min(rpmMin, r);
                rpmMax = std::max(rpmMax, r);
                ++n;
                if (std::abs(a - last) > 2 * constants::pi) {
                    // Interpolate the exact crossing inside this step.
                    const double four = 4 * constants::pi;
                    const double d = a > last ? last + four - a : four - last + a;
                    const double past = a > last ? four - a : a;
                    wraps.push_back((steps - past / d) * perStep - captureStart);
                }
            }
            last = a;
        }
        sim->endFrame();
        if (synth.m_inputChannels[0].data.size() == 0) continue;
        synth.renderAudio();
        const int got = synth.readAudioOutput((int)synth.m_audioBuffer.size(), chunk.data());
        rendered += got;
        if (captureStart >= 0) pcm.insert(pcm.end(), chunk.begin(), chunk.begin() + got);
        else if (t >= tCalibrate) minGain = std::min(minGain, synth.getLevelerGain());
    }

    FILE *f = fopen((out + ".s16").c_str(), "wb");
    fwrite(pcm.data(), 2, pcm.size(), f);
    fclose(f);
    f = fopen((out + ".json").c_str(), "w");
    fprintf(f, "{\"engine\":\"%s\",\"displacement_l\":%.4f,\"cylinders\":%d,\"rpm\":%.4f,\"rpm_min\":%.3f,"
        "\"rpm_max\":%.3f,\"brake_torque_nm\":%.2f,\"leveler_gain\":%.9g,\"wraps\":[",
        engine->getName().c_str(), units::convert(engine->getDisplacement(), units::L),
        engine->getCylinderCount(), rpmSum / n, rpmMin, rpmMax, torqueSum / n, minGain);
    for (size_t i = 0; i < wraps.size(); ++i) fprintf(f, "%s%.3f", i ? "," : "", wraps[i]);
    fprintf(f, "]}\n");
    fclose(f);
    _exit(0); // the core's destructors read uninitialised members; nothing left to flush
}
