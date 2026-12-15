# QNX SDP 8.0.0 Reference Resource Manager Makefile
# Note: POSIX threads (pthread_*) and monotonic clocks are built into QNX 8.0 libc.

ifndef QNX_TARGET
$(error QNX_TARGET is not set. Run: source ~/qnx800/qnxsdp-env.sh)
endif

ARCH ?= x86_64

ifeq ($(ARCH),aarch64)
  VARIANT := -Vgcc_ntoaarch64le
else ifeq ($(ARCH),x86_64)
  VARIANT := -Vgcc_ntox86_64
else
  $(error Unsupported ARCH '$(ARCH)'. Expected x86_64 or aarch64)
endif

CC        := qcc
TARGET    := qnxpulse_agent
SRCS      := src/qnxpulse_agent.c
BUILD_DIR := build/$(ARCH)
CFLAGS    := $(VARIANT) -std=c11 -O2 -Wall -Wextra -fstack-protector-strong -D_FORTIFY_SOURCE=2 -Isrc
LDFLAGS   := -lslog2

.PHONY: all clean info

all: $(BUILD_DIR)/$(TARGET)

$(BUILD_DIR)/$(TARGET): $(SRCS) src/qnxpulse_proto.h
	@mkdir -p $(BUILD_DIR)
	$(CC) $(CFLAGS) $(SRCS) -o $@ $(LDFLAGS)

clean:
	rm -rf build

info:
	@echo "Target:   $(TARGET)"
	@echo "ARCH:     $(ARCH) ($(VARIANT))"
	@echo "Compiler: $(CC)"
	@echo "Flags:    $(CFLAGS)"
	@echo "Libs:     $(LDFLAGS)"
