# Headless build of Engine Simulator's core + script interpreter (no Delta Studio, Discord or DTV).
cmake_minimum_required(VERSION 3.16)
project(engine-audio CXX)
set(CMAKE_CXX_STANDARD 17)
if (NOT CMAKE_BUILD_TYPE)
    set(CMAKE_BUILD_TYPE Release)
endif ()
set(ES "" CACHE PATH "Path to the engine-sim checkout")
set(SUB ${ES}/dependencies/submodules)

find_package(FLEX REQUIRED)
find_package(BISON 3.2 REQUIRED)
find_package(Boost CONFIG REQUIRED COMPONENTS filesystem)

add_compile_options("SHELL:-include ${CMAKE_CURRENT_SOURCE_DIR}/shim/compat.h" -w)
include_directories(${CMAKE_CURRENT_SOURCE_DIR}/shim ${SUB})

file(GLOB SCS_SRC ${SUB}/simple-2d-constraint-solver/src/*.cpp)
add_library(scs STATIC ${SCS_SRC})
# Its headers rely on MSVC looking up template members late.
target_compile_options(scs PRIVATE "SHELL:-include ${SUB}/simple-2d-constraint-solver/include/matrix.h")

add_library(csvio STATIC ${SUB}/csv-io/src/information.cpp ${SUB}/csv-io/src/csv_data.cpp)
target_compile_definitions(csvio PRIVATE PROJECT_NAMESPACE=atg_csv)

flex_target(lexer ${SUB}/piranha/flex-bison/scanner.l ${CMAKE_CURRENT_BINARY_DIR}/scanner.auto.cpp)
bison_target(parser ${SUB}/piranha/flex-bison/specification.y ${CMAKE_CURRENT_BINARY_DIR}/parser.auto.cpp
    DEFINES_FILE ${CMAKE_CURRENT_BINARY_DIR}/parser.auto.h)
add_flex_bison_dependency(lexer parser)
file(GLOB PIRANHA_SRC ${SUB}/piranha/src/*.cpp)
add_library(piranha STATIC ${PIRANHA_SRC} ${FLEX_lexer_OUTPUTS} ${BISON_parser_OUTPUTS})
target_include_directories(piranha PUBLIC
    ${SUB}/piranha/include ${SUB}/piranha/src ${CMAKE_CURRENT_BINARY_DIR})
target_link_libraries(piranha PUBLIC Boost::filesystem)

set(CORE audio_buffer camshaft crankshaft combustion_chamber connecting_rod convolution_filter
    cylinder_bank cylinder_head delay_filter derivative_filter direct_throttle_linkage dynamometer
    engine exhaust_system feedback_comb_filter filter fuel function gas_system gaussian_filter
    governor ignition_module impulse_response intake jitter_filter leveling_filter low_pass_filter
    part piston piston_engine_simulator simulator standard_valvetrain starter_motor synthesizer
    throttle transmission utilities valvetrain vehicle vehicle_drag_constraint vtec_valvetrain)
list(TRANSFORM CORE PREPEND ${ES}/src/)
list(TRANSFORM CORE APPEND .cpp)
file(GLOB SCRIPTING ${ES}/scripting/src/*.cpp)

add_executable(render render.cpp ${CORE} ${SCRIPTING})
target_include_directories(render PRIVATE ${ES})
target_link_libraries(render scs csvio piranha)
