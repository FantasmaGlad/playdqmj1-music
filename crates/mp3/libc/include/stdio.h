#pragma once
#include <stdarg.h>
#include <stddef.h>

typedef struct FILE FILE;

#define stderr ((FILE *) 0)
#define SEEK_SET 0
#define SEEK_END 2

int fflush(FILE *file);
int fseek(FILE *file, long place, int from);
int snprintf(char *text, size_t size, const char *format, ...);
int vfprintf(FILE *file, const char *format, va_list values);
long ftell(FILE *file);
size_t fread(void *items, size_t size, size_t count, FILE *file);
size_t fwrite(const void *items, size_t size, size_t count, FILE *file);
