#!/usr/bin/env python3
"""Render held-RPM captures with the headless Engine Simulator and cut them into seamless loops.

usage: make_loops.py <engine-sim checkout> <render binary> <work dir> <output dir> [--no-render]

Needs numpy, scipy and ffmpeg/ffprobe. Prints a measured table and exits non-zero on a failed check.
"""
import json, os, shutil, subprocess, sys
from concurrent.futures import ThreadPoolExecutor
import numpy as np
from scipy import signal

SR_IN, SR = 44100, 32000
SETTLE, CAPTURE = 7.0, 3.2          # seconds
FADE = 0.12                         # seam crossfade, seconds
PEAK = 10 ** (-3 / 20)
OFF_DB = -5.0                       # closed throttle sits this far below wide open
SIM_HZ = 20000

# rpm points, manifest idle/redline, and the synthesizer's input low-pass (0 = engine-sim's 1900 Hz)
ENGINES = {
    "v8":     dict(cyl=8,  idle=700,  redline=5500,  lp=0,    rpm=[700, 1500, 2500, 3500, 4500, 5500]),
    "v10":    dict(cyl=10, idle=1200, redline=12500, lp=3500, rpm=[1200, 3000, 5000, 7000, 9000, 11000, 12500]),
    "mower":  dict(cyl=1,  idle=900,  redline=3800,  lp=0,    rpm=[900, 1600, 2400, 3200, 3800]),
    "diesel": dict(cyl=6,  idle=500,  redline=2300,  lp=1000, rpm=[500, 900, 1300, 1800, 2300]),
}
LICENSE = (
    "Loops rendered offline with Engine Simulator (https://github.com/ange-yaghi/engine-sim), "
    "Copyright 2022 AngeTheGreat (Ange Yaghi), used under the MIT License. "
    "Full license text: tools/engine-audio/LICENSE.engine-sim")


def render(es, binary, work, name, rpm, load):
    out = os.path.join(work, f"{name}-{rpm}-{load}")
    subprocess.run([binary, f"assets/crashlab/{name}.mr", out, str(rpm), "1" if load == "on" else "0",
                    str(SETTLE), str(CAPTURE), str(SIM_HZ), str(ENGINES[name]["lp"])], cwd=es, check=True)


def k_weighted_rms(x):
    """RMS after an approximate ITU-R BS.1770 K-weighting, treating x as periodic."""
    f = np.fft.rfftfreq(len(x), 1 / SR)
    s = 2j * np.pi * np.maximum(f, 1e-3)
    w1 = 2 * np.pi * 38.1
    hp = s**2 / (s**2 + s * w1 / 0.5 + w1**2)
    w2, g = 2 * np.pi * 1682, 10 ** (4 / 20)
    shelf = (g * s**2 + np.sqrt(g) * s * w2 / 0.707 + w2**2) / (s**2 + s * w2 / 0.707 + w2**2)
    return np.sqrt(np.mean(np.fft.irfft(np.fft.rfft(x) * hp * shelf, len(x)) ** 2))


def cut_loop(path):
    meta = json.loads(open(path + ".json").read().replace("inf", "Infinity").replace("nan", "NaN"))
    x = np.fromfile(path + ".s16", dtype="<i2").astype(float)
    if abs(x).max() >= 32767:
        raise ValueError("capture clipped")
    x -= x.mean()
    x = signal.sosfiltfilt(signal.butter(2, 25, "high", fs=SR_IN, output="sos"), x)
    x = signal.sosfiltfilt(signal.butter(8, 14500, "low", fs=SR_IN, output="sos"), x)
    up = 8                                              # band-limited upsample, then interpolate
    xu = signal.resample_poly(x, up, 1)
    at = lambda pos: np.interp(pos * up, np.arange(len(xu)), xu)

    w = np.array(meta["wraps"])
    period = np.polyfit(np.arange(len(w)), w, 1)[0]     # samples per 720 degrees
    first = w[np.searchsorted(w, (FADE + 0.1) * SR_IN)]
    room = min(1.9, (len(x) - first) / SR_IN - 0.1)
    # Whole number of cycles between 1.2 s and 1.9 s whose length best fits whole output samples.
    ks = range(int(np.ceil(1.2 * SR_IN / period)), int(room * SR_IN / period) + 1)
    k = min(ks, key=lambda k: abs(k * period * SR / SR_IN - round(k * period * SR / SR_IN)) / k)
    n = round(k * period * SR / SR_IN)
    step = k * period / n
    y = at(first + np.arange(n) * step)
    # Blend the end of the loop into the audio that really preceded its start.
    m = int(FADE * SR)
    pre = at(first + np.arange(-m, 0) * step)
    tail = y[-m:]
    rho = max(0.0, np.corrcoef(pre, tail)[0, 1])
    b = np.linspace(0, 1, m + 2)[1:-1]
    y[-m:] = (tail * (1 - b) + pre * b) / np.sqrt((1 - b) ** 2 + b**2 + 2 * b * (1 - b) * rho)
    y -= y.mean()
    return y * PEAK / abs(y).max(), k, n, meta, rho


def decode(path):
    raw = subprocess.run(["ffmpeg", "-v", "error", "-i", path, "-f", "f32le", "-"],
                         check=True, capture_output=True).stdout
    return np.frombuffer(raw, "<f4").astype(float)


def measure(y, k, n, cyl):
    """All figures come from the decoded FLAC. The loop is exactly periodic, so FFT bins are exact."""
    f = np.fft.rfftfreq(n, 1 / SR)
    p = abs(np.fft.rfft(y)) ** 2
    cycle_hz = k * SR / n
    # A shared period of 720 degrees shows up as energy on multiples of the cycle bin k.
    harmonic = p[k::k].sum() / p[1:].sum()
    fire = p[k * cyl :: k * cyl].sum() / p[1:].sum()
    peak_order = f[1:][np.argmax(p[1:])] / cycle_hz
    # Seam: the step y[-1] -> y[0], and the change of slope either side of it, against the largest
    # 0.1 % found anywhere in the loop. Above 1 would mean a step the engine itself never makes.
    d = abs(np.diff(y, append=y[0]))
    d2 = abs(np.diff(y, n=2, append=y[:2]))
    seam = max(d[-1] / np.percentile(d, 99.9), d2[-2:].max() / np.percentile(d2, 99.9))
    return dict(cycle_hz=cycle_hz, fire_hz=cyl * cycle_hz, harmonic=harmonic, fire=fire,
                peak_hz=f[1:][np.argmax(p[1:])], peak_order=peak_order,
                rms=np.sqrt(np.mean(y**2)), peak=abs(y).max(),
                centroid=(f * p).sum() / p.sum(), centroid_amp=(f * p**.5).sum() / (p**.5).sum(),
                seam=seam, dc=y.mean())


def main():
    args = [a for a in sys.argv[1:] if not a.startswith("--")]
    es, binary, work, out = map(os.path.abspath, args)
    os.makedirs(work, exist_ok=True)
    os.makedirs(out, exist_ok=True)
    jobs = [(e, r, l) for e, c in ENGINES.items() for r in c["rpm"] for l in ("on", "off")]
    if "--no-render" not in sys.argv:
        dst = os.path.join(es, "assets/crashlab")
        shutil.copytree(os.path.join(os.path.dirname(os.path.abspath(__file__)), "engines"), dst, dirs_exist_ok=True)
        with ThreadPoolExecutor(max(1, (os.cpu_count() or 4) - 4)) as pool:
            list(pool.map(lambda j: render(es, binary, work, *j), jobs))

    rows, bad = [], []
    for e, r, l in jobs:
        y, k, n, meta, rho = cut_loop(os.path.join(work, f"{e}-{r}-{l}"))
        name = f"{e}-{r}-{l}.flac"
        pcm = np.round(y * 32767).astype("<i2").tobytes()
        subprocess.run(["ffmpeg", "-v", "error", "-y", "-f", "s16le", "-ar", str(SR), "-ac", "1", "-i", "-",
                        "-c:a", "flac", "-compression_level", "12", "-sample_fmt", "s16", "-map_metadata", "-1",
                        "-fflags", "+bitexact", os.path.join(out, name)], input=pcm, check=True)
        z = decode(os.path.join(out, name))
        m = measure(z, k, n, ENGINES[e]["cyl"]) | dict(
            engine=e, load=l, file=name, k=k, n=n, rho=rho, rpm=120 * k * SR / n, sim_rpm=meta["rpm"],
            torque=meta["brake_torque_nm"], loud=k_weighted_rms(z), level=1 / meta["leveler_gain"],
            size=os.path.getsize(os.path.join(out, name)))
        m["crest"] = 20 * np.log10(m["peak"] / m["rms"])
        if (len(z) != n or not np.isfinite(z).all() or m["rms"] < 0.02 or m["crest"] > 20 or m["peak"] > 0.72
                or m["seam"] > 1 or abs(m["rpm"] - r) > 0.002 * r or abs(m["rpm"] - m["sim_rpm"]) > 0.5):
            bad.append(name)
        rows.append(m)

    # One loudness target for every engine: the quietest loop (after its on/off offset) plays at gain 1.
    off = lambda m: 10 ** (OFF_DB / 20) if m["load"] == "off" else 1.0
    target = min(m["loud"] / off(m) for m in rows)
    for m in rows:
        m["gain"] = round(target * off(m) / m["loud"], 3)
    manifest = {"license": LICENSE, "engines": {
        e: {"idle": c["idle"], "redline": c["redline"], "loops": [
            {"rpm": round(m["rpm"], 2), "load": m["load"], "file": m["file"], "gain": m["gain"]}
            for m in rows if m["engine"] == e]} for e, c in ENGINES.items()}}
    with open(os.path.join(out, "manifest.json"), "w") as f:
        json.dump(manifest, f, indent=2)
        f.write("\n")

    print(f"{'file':21}{'rpm':>9}{'sec':>6}{'cyc':>4}{'Nm':>7}{'fireHz':>8}{'peakHz':>8}{'order':>6}{'720%':>6}{'fire%':>6}"
          f"{'cent':>6}{'centA':>6}{'rms':>7}{'pk':>6}{'crest':>6}{'seam':>6}{'rho':>6}{'simLvl':>8}{'gain':>7}{'kB':>5}")
    for m in rows:
        print(f"{m['file']:21}{m['rpm']:9.2f}{m['n'] / SR:6.2f}{m['k']:4d}{m['torque']:7.0f}{m['fire_hz']:8.1f}{m['peak_hz']:8.1f}"
              f"{m['peak_order']:6.1f}{100 * m['harmonic']:6.0f}{100 * m['fire']:6.0f}{m['centroid']:6.0f}{m['centroid_amp']:6.0f}"
              f"{20 * np.log10(m['rms']):7.1f}{20 * np.log10(m['peak']):6.2f}{m['crest']:6.1f}{m['seam']:6.2f}{m['rho']:6.2f}"
              f"{20 * np.log10(m['level']):8.1f}{m['gain']:7.3f}{m['size'] / 1000:5.0f}")
    print(f"total {sum(m['size'] for m in rows) / 1e6:.2f} MB, {len(rows)} loops; failed checks: {bad or 'none'}")
    return bool(bad)


if __name__ == "__main__":
    sys.exit(main())
