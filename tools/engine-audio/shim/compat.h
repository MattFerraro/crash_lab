// Force-included into every engine-sim source file so the MSVC-only code builds with clang.
#pragma once
#include <cassert>
#include <cmath>
#include <cstdint>
#include <cstdlib>
#include <cstring>
#ifndef __forceinline
#define __forceinline inline __attribute__((always_inline))
#endif
#define __int64 long long
