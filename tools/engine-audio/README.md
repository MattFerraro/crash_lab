# Engine loops

The files in `public/audio/engines/` are recordings of [Engine Simulator](https://github.com/ange-yaghi/engine-sim)
(MIT, see `LICENSE.engine-sim`) running headless, with a dyno holding each engine at a fixed RPM.

Regenerate everything (about 3 minutes, mostly simulation):

    tools/engine-audio/build.sh /some/scratch/dir

It clones a pinned commit, applies `engine-sim.patch` and `piranha.patch` (clang portability, one
out-of-bounds write on engines with more than 8 cylinders, and exhaust delays that follow the simulation
rate), builds `render.cpp`, and runs `make_loops.py`, which prints a table of measurements and fails if a
loop breaks a check. Use `OUT=/some/dir` to write somewhere else.

- `engines/*.mr`: the four engines. `v8` is engine-sim's own Chevy 454; `v10` and `mower` are lightly edited
  copies; `diesel` is an inline six made up for this game. engine-sim cannot model compression ignition, so
  the diesel is a big, slow, muffled spark-ignition engine.
- `ENGINES` at the top of `make_loops.py`: RPM points and each engine's tone filter. `OFF_DB` sets how much
  quieter closed throttle is.

`manifest.json`: every file peaks at -3 dBFS, so multiply by `gain` on playback. `on` loops then have equal
loudness at every RPM and across engines, and `off` loops sit 5 dB lower. To play at another RPM, set the
playback rate to `wanted / loop.rpm`.
