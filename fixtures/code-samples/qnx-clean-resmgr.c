#include <errno.h>
#include <pthread.h>
#include <stdint.h>
#include <string.h>
#include <sys/neutrino.h>
#include <sys/slog2.h>
#include <time.h>

typedef struct {
    uint32_t seq;
    uint32_t brake_bar_kpa;
} pulse_brake_frame_t;

static pthread_mutex_t g_state_mtx;
static pulse_brake_frame_t g_prealloc_frame;

static int init_pi_mutex(pthread_mutex_t *mtx) {
    pthread_mutexattr_t attr;
    if (pthread_mutexattr_init(&attr) != 0) {
        return -1;
    }
    if (pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT) != 0) {
        pthread_mutexattr_destroy(&attr);
        return -1;
    }
    int rc = pthread_mutex_init(mtx, &attr);
    pthread_mutexattr_destroy(&attr);
    return rc;
}

int main(void) {
    slog2_buffer_t slog_handle = NULL;
    slog2_buffer_set_config_t buf_cfg = { 0 };
    buf_cfg.num_buffers = 1;
    buf_cfg.buffer_set_name = "qnxpulse_resmgr";
    buf_cfg.verbosity_level = SLOG2_INFO;
    slog2_register(&buf_cfg, &slog_handle, 0);

    int chid = ChannelCreate(0);
    if (chid < 0 || init_pi_mutex(&g_state_mtx) != 0) {
        return 1;
    }

    int coid = ConnectAttach(0, 0, chid, _NTO_SIDE_CHANNEL, 0);
    struct timespec next = { 0 };
    clock_gettime(CLOCK_MONOTONIC, &next);

    for (uint32_t i = 0; i < 4; i++) {
        char status_msg[64];
        pthread_mutex_lock(&g_state_mtx);
        g_prealloc_frame.seq = i;
        g_prealloc_frame.brake_bar_kpa = 3200;
        snprintf(status_msg, sizeof(status_msg), "frame=%u ok", i);
        pthread_mutex_unlock(&g_state_mtx);

        uint64_t timeout_ns = 500000ULL;
        uint32_t reply = 0;
        TimerTimeout(CLOCK_MONOTONIC, _NTO_TIMEOUT_SEND | _NTO_TIMEOUT_REPLY, NULL, &timeout_ns, NULL);
        MsgSend(coid, &g_prealloc_frame, sizeof(g_prealloc_frame), &reply, sizeof(reply));
        slog2f(slog_handle, 1, SLOG2_INFO, "%s", status_msg);

        next.tv_nsec += 1000000L;
        if (next.tv_nsec >= 1000000000L) {
            next.tv_sec += 1;
            next.tv_nsec -= 1000000000L;
        }
        clock_nanosleep(CLOCK_MONOTONIC, TIMER_ABSTIME, &next, NULL);
    }

    ConnectDetach(coid);
    ChannelDestroy(chid);
    return 0;
}
