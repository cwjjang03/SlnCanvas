#pragma once

class Counter {
public:
    int Add(int delta);
    int Apply(int limit);
private:
    int value = 0;
};
