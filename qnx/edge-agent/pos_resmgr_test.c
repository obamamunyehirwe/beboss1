/*
 * BeBoss QNX POS resource-manager smoke test.
 *
 * Opens /dev/beboss/pos0 with standard POSIX calls, writes a clearly marked
 * diagnostic ESC/POS job, then reads the Neutrino IPC acknowledgement.
 */
#include <fcntl.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

#define BEBOSS_POS_DEVICE_PATH "/dev/beboss/pos0"

int main(void)
{
    static const unsigned char test_receipt[] = {
        0x1b, 0x40,
        'B','e','B','o','s','s',' ','Q','N','X',' ','P','O','S',' ','T','E','S','T','\n',
        'T','E','S','T',' ','O','N','L','Y',' ','-',' ','N','O',' ','S','A','L','E','\n',
        0x1d, 0x56, 0x42, 0x00
    };
    char status[1024];
    int descriptor;
    ssize_t written;
    ssize_t read_count;

    descriptor = open(BEBOSS_POS_DEVICE_PATH, O_RDWR);
    if (descriptor == -1) {
        perror("BeBoss POS resource-manager test: open");
        return EXIT_FAILURE;
    }

    written = write(descriptor, test_receipt, sizeof(test_receipt));
    if (written != (ssize_t)sizeof(test_receipt)) {
        perror("BeBoss POS resource-manager test: write");
        (void)close(descriptor);
        return EXIT_FAILURE;
    }

    if (lseek(descriptor, 0, SEEK_SET) == (off_t)-1) {
        perror("BeBoss POS resource-manager test: lseek");
        (void)close(descriptor);
        return EXIT_FAILURE;
    }

    read_count = read(descriptor, status, sizeof(status) - 1u);
    if (read_count <= 0) {
        perror("BeBoss POS resource-manager test: read");
        (void)close(descriptor);
        return EXIT_FAILURE;
    }
    status[read_count] = '\0';
    (void)close(descriptor);

    if (strstr(status, "\"status\":\"accepted\"") == NULL ||
        strstr(status, "\"device\":\"/dev/beboss/pos0\"") == NULL) {
        (void)fprintf(stderr, "Invalid POS resource-manager acknowledgement: %s\n", status);
        return EXIT_FAILURE;
    }

    (void)printf("PASS pos_device=%s bytes=%ld status=%s",
                 BEBOSS_POS_DEVICE_PATH, (long)written, status);
    (void)puts("PASS BeBoss QNX POS resource-manager test completed (diagnostic only; no sale recorded).");
    return EXIT_SUCCESS;
}
