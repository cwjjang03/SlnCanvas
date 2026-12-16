#include "Counter.h"

int Counter::Add(int delta) {
    value += delta;
    return value;
}

int Counter::Apply(int limit) {
    if (value < limit) {
        return Add(1);
    }
    return value;
}
