package com.shooting_simulator.web;

import org.teavm.extension.spi.reflection.SimpleReflectionPolicy;

/** Tells TeaVM what {@link Json} looks at while running: it leaves out everything it isn't told about. */
public class WebReflection extends SimpleReflectionPolicy {
    @Override
    protected void setup() {
        for (String part : new String[]{"json", "simulation", "util.math.geometry"}) {
            selectPackage("com.shooting_simulator." + part, true)
                    .reflectableFields(INSTANCE)
                    .reflectableMethods(named("<init>"));
        }
    }
}
