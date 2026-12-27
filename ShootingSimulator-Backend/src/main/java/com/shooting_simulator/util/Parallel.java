package com.shooting_simulator.util;

import java.util.stream.BaseStream;
import java.util.stream.IntStream;

public class Parallel {

    /** 0 to {@code count - 1}, spread over all the cores. In a browser, which has one for us, they run one by one. */
    public static IntStream range(int count) {
        // Through BaseStream because TeaVM, which builds the solver for the browser, has no IntStream.parallel()
        BaseStream<Integer, IntStream> stream = IntStream.range(0, count);
        return stream.parallel();
    }
}
