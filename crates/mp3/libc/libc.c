#include <ctype.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

#define ARENA_BYTES (1u << 20)
#define ALIGNMENT 16u

static _Alignas(ALIGNMENT) unsigned char arena[ARENA_BYTES];
static size_t used;
static size_t held;

void *calloc(size_t count, size_t size)
{
    size_t bytes;
    unsigned char *block = arena + used;

    if (__builtin_mul_overflow(count, size, &bytes) || bytes > ARENA_BYTES - used - ALIGNMENT)
        return NULL;
    used += (bytes + ALIGNMENT - 1) & ~(size_t) (ALIGNMENT - 1);
    held += 1;
    return memset(block, 0, bytes);
}

void free(void *block)
{
    if (block == NULL)
        return;
    held -= 1;
    if (held == 0)
        used = 0;
}

int tolower(int sign)
{
    return sign >= 'A' && sign <= 'Z' ? sign + ('a' - 'A') : sign;
}

int snprintf(char *text, size_t size, const char *format, ...)
{
    (void) format;
    if (size > 0)
        text[0] = '\0';
    return 0;
}

int vfprintf(FILE *file, const char *format, va_list values)
{
    (void) file;
    (void) format;
    (void) values;
    return 0;
}

int fflush(FILE *file)
{
    (void) file;
    return 0;
}

char *strncpy(char *to, const char *from, size_t size)
{
    size_t at = 0;

    for (; at < size && from[at] != '\0'; at += 1)
        to[at] = from[at];
    memset(to + at, 0, size - at);
    return to;
}

static void swap(unsigned char *one, unsigned char *other, size_t size)
{
    for (size_t at = 0; at < size; at += 1) {
        unsigned char byte = one[at];
        one[at] = other[at];
        other[at] = byte;
    }
}

static void sink(unsigned char *items, size_t at, size_t count, size_t size, int (*compare)(const void *, const void *))
{
    for (size_t child = 2 * at + 1; child < count; child = 2 * at + 1) {
        if (child + 1 < count && compare(items + child * size, items + (child + 1) * size) < 0)
            child += 1;
        if (compare(items + at * size, items + child * size) >= 0)
            return;
        swap(items + at * size, items + child * size, size);
        at = child;
    }
}

void qsort(void *base, size_t count, size_t size, int (*compare)(const void *, const void *))
{
    unsigned char *items = base;

    for (size_t at = count / 2; at > 0; at -= 1)
        sink(items, at - 1, count, size, compare);
    for (size_t last = count; last > 1; last -= 1) {
        swap(items, items + (last - 1) * size, size);
        sink(items, 0, last - 1, size, compare);
    }
}
