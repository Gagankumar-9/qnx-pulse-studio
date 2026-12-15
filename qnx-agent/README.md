# QNX Pulse Studio — Target C Reference Agent (`/dev/qnxpulse`)

Optional QNX SDP 8.0.0 C11 Resource Manager (`resmgr`) reference agent for live on-target Neutrino telemetry sampling.

## Architecture

1. **`/proc/<pid>/as` Sampling (`DCMD_PROC_TIDSTATUS`)**: Reads `procfs_status` (`priority`, `real_priority`, `policy`, `state`, `last_cpu`, `blocked.wait.pid`) using zero dynamic heap allocations inside the 500 ms `clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, ...)` loop.
2. **`/dev/qnxpulse` Resource Manager**: Registers a read-only character device node via `dispatch_create()`, `iofunc_func_init()`, `iofunc_attr_init()`, `resmgr_attach()`, and `dispatch_block()` / `dispatch_handler()`, protected by a `PTHREAD_PRIO_INHERIT` mutex.
3. **Host Bridge**: Operators read bounded JSON telemetry frames directly from `/dev/qnxpulse` or inspect offline `pidin` / `traceprinter` / `slog2info` captures in QNX Pulse Studio with zero mandatory target install.

## Cross-Compilation (QNX SDP 8.0.0)

```sh
source ~/qnx800/qnxsdp-env.sh

# Build for x86_64 target
make ARCH=x86_64

# Build for ARM64 (aarch64) target
make ARCH=aarch64
```

## Target Execution & Verification

```sh
# Deploy and start on QNX 8.0 target
./build/x86_64/qnxpulse_agent &

# Read live JSON telemetry snapshot from Resource Manager
cat /dev/qnxpulse
```
