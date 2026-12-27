# Crash Lab
## Game design and implementation brief · 26 December 2026

**Pitch** — Put a screaming Formula V10 in a monster truck, launch it through a glass scoreboard and watch a loose wheel knock over the last bowling pin. Then try to do it again on purpose.

Build a single-player, third-person Three.js game for a six-year-old with a USB gamepad and an M1 MacBook Air or similar. Ship as a static website on Vercel. The reference is the freedom and airtime of the Rush 2 stunt track. Create an original stadium, vehicles, artwork, effects and sounds. Give full-sized vehicles the glossy finishes, wild proportions and improbable engineering of die-cast fantasy cars brought to life.

### Decisions and scope

The agreed setting is a full-scale outdoor stadium. One player has the whole place to themselves. No traffic, AI opponents or multiplayer in the first release. Keep multiplayer as a future possibility. Most things the player aims at should break, move or trigger something else. Keep the arena usable through unlimited destruction. Immediate variety matters more than progression.

The layouts, numbers and specific parts below are proposed starting points. Tune them in playtests. If scope gets tight, protect the first jump, the chain reactions and the engine swaps.

## The first minute

1. Open on a running monster truck. A large animated trigger icon invites the player to squeeze. A click or key also starts play. Skip profiles, tutorials and vehicle selection. Use the first interaction to enable audio.
2. Straight ahead, a wide orange ramp points through a glass panel painted with a bullseye. Hold the accelerator and nothing else. Within five seconds the truck should be airborne.
3. The glass bursts outward. The truck plows into giant pins on the landing apron. A pin hits a striped drum, the blast releases a huge tire, and the tire rolls downhill through a stack of vans. Frame the sequence in front of the moving camera. Make each cause visible before its effect.
4. A clean landing gets cheering and a burst of exhaust. A roof landing gets a spectacular pileup and an automatic recovery. Both earn a badge. Neither interrupts play.
5. The exit curves around to face two obvious choices, a blue halfpipe and a giant orange loop. Leave a clear path to turn around and repeat the first jump.

**Playtest criterion** — Hand over the controller without explaining the game. Can the child cause something wonderful, recognize what caused it and choose what to try next?

## Stadium layout

Start with a roughly 480 × 360 m oval, open sky, distant mountains, grandstands, giant floodlights and animated crowd colors. Use vehicle-scale details such as service doors and lane markings to sell the size. Leave long sightlines across the infield. Keep the tallest structures near the perimeter.

| Area | Driving line | Payoff |
| --- | --- | --- |
| South starting grid | 55 m straight into a 24 m wide ramp, 6 m rise, roughly 25° at the lip | Glass target and bowling chain described above |
| West wall | Blue halfpipe with flared entrances and a shallow return lane | Build height, smash hanging stars, drop back in |
| North end | Long boost lane up a red ski jump | Clear a row of crushable buses or land right on them |
| East side | Orange vertical loop with a bypass and automatic speed strip | Exit through a curtain of cardboard boxes into the infield |
| Center | Low intersecting wedge ramps, one banked for rolls | Jump from any direction, scatter stacks of tires and barrels |
| Outer circuit | Continuous banked road with curved walls and frequent openings | Regain speed, find the next landmark, turn back into play |

Keep the first landing area separate from crossing ramps. At 30 m/s off a 25° lip with 14 m/s² gravity, expect roughly 59 m of horizontal travel to ground from 6 m up. Put the glass about 20 m past the lip, spanning the flight path, and scatter pins across 45–80 m. Test every chassis and engine. Widen the target or adjust the launch speed before adding steering assistance.

Mark permanent structures with solid colored edges. Use striped bases, visible seams and exaggerated targets on breakables. Give explosive drums a pulsing star icon and a distinct silhouette. Avoid relying on color or written signs alone.

## Driving and stunts

Use meters, seconds and a fixed 60 Hz simulation. Start with a single rigid chassis, rounded collision hull, four suspension raycasts, spring damping, lateral grip and arcade drive forces. Animate wheels and body roll separately. Keep the center of mass low. Tune the monster truck to look top-heavy while remaining easy to steer.

- **Ground** — Reach 30 m/s in about 2.5 seconds on the starter truck. Reduce steering lock at speed, soften hard stick inputs and damp sideways sliding when the handbrake is released. Allow reversing after a short hold at rest. Boost recharges automatically in about three seconds.
- **Ramps** — Use smooth collision surfaces without seams or sharp lips. Preserve the tangent velocity at takeoff. The opening boost strip eases vehicles toward 30 m/s on a committed run. Allow slow exploration elsewhere. Give the big jump 4–6 seconds of flight.
- **Air** — Left stick up pitches the nose down, down pulls it up, left/right roll. Apply a short dead zone after takeoff so steering onto a ramp doesn't immediately roll the car. A held direction completes a revolution in about 1.2 seconds. Release to damp rotation. Give one extra jump per flight, refreshed by sustained ground contact.
- **Landing** — With the stick neutral and ground approaching, blend toward wheels parallel to the surface over the final 0.4 seconds. Preserve intentional held spins. Accept scruffy landings and absorb high vertical loads. Never explode solely because a wheels-down landing was fast.
- **Loop** — Use a guided path through the loop with lateral freedom, minimum entry speed and smooth release at the exit. Blend the camera to a side view that shows the entire loop. Exit cleanly on reset.
- **Recovery** — A big roof impact triggers a comic vehicle breakup. For a slow rollover, flip upright after 0.8 seconds. Restore control within two seconds either way. Reset immediately to a recent clear, grounded pose facing open space with momentum. Fall back to the starting grid if blocked.

### Controls

Use standard Gamepad API mappings where available. Show button pictures and animate the relevant input. Make the whole experience playable without touching the keyboard after starting.

| Action | Xbox-style pad | Keyboard |
| --- | --- | --- |
| Accelerate / brake and reverse | RT / LT | W / S |
| Steer / roll in flight | Left stick horizontal | A / D |
| Pitch in flight | Left stick vertical | Up / Down |
| Boost | A | Space |
| Jump / double jump | X | J |
| Handbrake | B | Shift |
| Rescue | Y | R |
| Horn | LB | H |
| Garage / resume | Menu | Escape |
| Choose, fit, back | D-pad, A, B | Arrows, Enter, Escape |

Poll each frame, use edges for one-shot actions, start with a 0.15 radial stick dead zone and remember the last active device. Prompt for a button press if no controller is visible. Pause on disconnect or focus loss, clear held inputs and allow keyboard takeover. Provide a simple remap screen for nonstandard USB pads. Verify with the actual controller and browser before gifting.

### Camera and rewards

Keep the horizon steady during flips. Follow travel direction with a spring arm roughly 7 m back and 3 m high, scaled for vehicle size. Pull back on big jumps, aim toward the landing and fade obstructing debris. Widen the field of view gently under boost. Keep shake short and optional.

Track accumulated rotation around local axes while airborne. Give credit for a flip or roll at about 300°, with another award each additional 360°. Award airtime, pins hit, biggest chain and spectacular wrecks independently. Show one large illustrated badge at a time, then fade it. Keep personal bests locally. No lost points, currency, lives, mandatory objectives, countdowns or locked core parts.

## The garage

Open directly over the paused stadium. Show the actual vehicle on a turntable with giant picture tiles for body, engine, wheels, paint and extras. Preview each change instantly, including a short throttle blip. One prominent drive button returns to play. Remember each body's last configuration. Include a dice button and an undo button.

**Launch roster** — A classic monster pickup, a monster school bus, a blown muscle car, a wedge supercar, an open-wheel racer and a tiny hatchback. Give each a distinct silhouette, horn, suspension animation and steering feel. All six are available immediately.

| Engine | Visible and audible personality | Gameplay effect |
| --- | --- | --- |
| V8 | Shaking scoop and deep burble | Predictable baseline |
| Formula V10 | Exposed intake trumpets and rising shriek | Quick shifts and higher top speed |
| Diesel | Twin stacks and short smoke puffs | Brief wheelies and strong pushing power |
| Jet | Huge turbine, spool whine and heat shimmer | Long, dramatic boost |
| Lawn mower | Tiny vibrating motor, pull cord and puttering | Comically slow start followed by a surprise power surge |

Every engine fits every body. Mount oversized parts proudly through the hood using named sockets. Keep engine visuals separate from handling parameters. Cap the handling changes so every combination can clear the opening jump. Add three wheel sizes, metallic and candy paints, flame and lightning decals, silly hats, giant wings and selectable horns. Recalculate ride height for wheel changes. Cosmetic accessories have no blocking collision.

A favorite combination to test is the monster school bus with tiny wheels, a Formula V10 and a cowboy hat. Make the hat fly off during a wreck and land back on the roof after recovery.

## Destruction that stays fun

**Permanent** — Ground, ramp surfaces, loop, containment walls, structural supports and reset points. Everything decorative on those structures can break, including signs, glass, lights and cladding.

**Reactive** — Pins tumble, tire stacks scatter, parked vans squash, crates splinter, glass bursts, drums explode and suspended loads fall when their supports break. Any moving prop can hit another. Big tires should still be dangerous to props after the car has driven away.

Implement reusable prop groups with intact, active, spent and rebuilding states. Each prop has a mass class, impact threshold, reaction type, home transform and group ID.

1. Convert contacts into queued impact events after each physics step. Use normal impulse and authored thresholds. Let the truck plow through light props with little speed loss.
2. On a break, remove the intact collider once. Spawn a few physical pieces plus many cheap visual fragments. A drum schedules a radial impulse and damage event with distance falloff. Delay successive blasts by roughly 0.12–0.25 seconds so the player can follow the chain.
3. Carry the initiating event ID through the chain for scoring. Allow each explosive to fire once per rebuild. Process a bounded queue each step. Preserve important reactions when the debris pool is full by recycling sleeping cosmetic pieces first.
4. Let blasts launch the player's car with a capped impulse. Give brief immunity after a breakup. Never trap the player in repeated resets.
5. Restore a spent group after about 12 seconds once off camera, clear of moving objects and more than 35 m from the player. If the child stays nearby, offer a big circular-arrow pad that visibly rebuilds the attraction when driven over. Defer occupied locations. Add **Rebuild stadium** to the pause menu.

For the opening chain, put several drums behind the pins and a restrained tire above a sloped chute. A drum blast breaks the latch. Gravity does the rest. Give the chute low guide rails and a wide row of vans at the bottom. The child should be able to trigger it backwards by hitting the latch directly.

## Presentation

Use bright sunlight, saturated enamel, polished metal, visible suspension travel, tire smoke, painted concrete and chunky silhouettes. Use a shared environment map for glossy reflections, baked ambient shading for the stadium and a small moving shadow region around the car. Keep the jump lip and horizon readable through every effect.

Layer an expanding fireball, dust ring, sparks, spinning panels and a bassy pop. Keep smoke short enough to see the next target. Avoid rapid flashes. Provide reduced motion, shake off, independent engine/effects volume and mute. Use original or licensed sounds. Crossfade engine loops with RPM and throttle, cap overlapping impacts and duck the engine briefly for big hits.

## Engineering handoff

- **Stack** — TypeScript, Vite, Three.js, Rapier 3D for browser physics and Web Audio. Use glTF assets and shared materials. Keep startup assets local to the deployment. No account, server, analytics or network dependency during play.
- **Structure** — Input produces one action snapshot per driver. Vehicle control consumes that snapshot. Keep stunt tracking, destruction, resets, camera, audio and garage UI separate. Store vehicle sockets, handling presets, prop groups and spawn poses in data. Bind the camera and HUD to a vehicle ID so a later second player is possible. Ship one driver and one viewport.
- **Frame loop** — Sample controls, step physics using an accumulator with at most four catch-up steps, drain contact events, interpolate visuals and update camera and audio. Discard accumulated time on resume. Never advance gameplay while in the garage.
- **Persistence** — Store versioned settings, builds and personal bests in localStorage. Validate IDs on load. Fall back to defaults if storage is unavailable or corrupt.
- **Deployment** — Commit the lockfile. Use npm ci and npm run build with dist as Vercel's output directory. Test the production preview over HTTPS, including WASM loading, controller activation, audio unlock, refresh and a cold start. Include a clear retry screen for failed asset loads.

### M1 MacBook Air performance plan

Target sustained 60 fps at roughly 1600 × 900 internal resolution. Treat all budgets as estimates until measured on hardware. Avoid rendering at uncapped Retina resolution. Start with 80 awake dynamic props, 24 physical debris pieces, instanced cosmetic fragments and roughly 150 visible draw calls. Reserve capacity for the player and chain-critical objects.

Batch static geometry by zone, instance repeated props, sleep settled bodies, pool effects and use simple colliders. Keep distant destruction visible at low detail. Reduce render scale, shadow resolution, smoke density and cosmetic debris before sacrificing driving response or chain reactions. Avoid full-scene real-time reflections. Profile a sustained 15-minute run on battery and plugged in, with repeated pileups. Record frame times, active bodies, draw calls and memory growth.

## Build order and acceptance

1. **Prove the jump.** Graybox the starting straight, truck, chase camera, air control, pin rack and reset. Test with the USB pad on the target Mac. Holding only throttle must work.
2. **Prove the destruction.** Finish the complete drum, tire and van sequence, including rebuilding. Trigger it ten times in a row without leaving the arena. Verify a loose object can start the chain on its own.
3. **Prove the garage.** Swap a V10 into the truck, hear and see the change, drive out and reload. Run an automated straight-line launch for all 30 body and engine combinations at each wheel size.
4. **Complete the stadium.** Add the remaining attractions and final art. Test loop recovery, backwards approaches, roof landings, controller loss, pad-only menu navigation, muted play and repeated resets.
5. **Watch a child play.** Leave the controller in their hands for five minutes. Note where they stop, get lost, ask for help or laugh and immediately try again. Fix the first three and build more of the fourth.

Save the volcano, vehicle cannon, extra arenas and local split-screen for later. The first release succeeds when the player can invent a stunt, cause a glorious mess and immediately have another go.
