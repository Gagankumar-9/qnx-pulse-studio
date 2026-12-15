#include <errno.h>
#include <pthread.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <sys/neutrino.h>
#include <unistd.h>

typedef struct {
    uint32_t seq;
    float pressure_bar;
} brake_cmd_t;

static pthread_mutex_t brake_mtx;
static volatile int running = 1;

int main(int argc, char **argv) {
    int coid = argc > 1 ? atoi(argv[1]) : 1;
    int chid = ChannelCreate(_NTO_CHF_FIXED_PRIORITY);
    if (chid < 0) {
        return EXIT_FAILURE;
    }

    pthread_mutex_init(&brake_mtx, NULL);

    char diag_buf[64];
    uint32_t tick = 0;

    while (running) {
        brake_cmd_t *pkt = (brake_cmd_t *)malloc(sizeof(brake_cmd_t));
        if (pkt == NULL) {
            break;
        }

        pthread_mutex_lock(&brake_mtx);
        pkt->seq = tick++;
        pkt->pressure_bar = 42.5f;
        sprintf(diag_buf, "brake_seq=%u", pkt->seq);
        pthread_mutex_unlock(&brake_mtx);

        int reply = 0;
        if (MsgSend(coid, pkt, sizeof(*pkt), &reply, sizeof(reply)) < 0) {
            free(pkt);
            break;
        }

        free(pkt);
        usleep(1000);
        if (tick >= 100) {
            running = 0;
        }
    }

    ChannelDestroy(chid);
    return 0;
}
