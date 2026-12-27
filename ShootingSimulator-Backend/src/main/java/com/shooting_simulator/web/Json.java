package com.shooting_simulator.web;

import com.shooting_simulator.simulation.obstacles.CircleObstacle;
import com.shooting_simulator.simulation.obstacles.Obstacle;
import com.shooting_simulator.simulation.obstacles.PolygonObstacle;

import java.lang.reflect.Constructor;
import java.lang.reflect.Field;
import java.lang.reflect.Modifier;
import java.lang.reflect.ParameterizedType;
import java.lang.reflect.Type;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;
import java.util.function.DoubleFunction;

/**
 * Reads the page's requests and writes the replies in the browser, where Gson can't make records (TeaVM has no
 * reflection for them). Knows only what the packets use, and gives the same as Gson does: JsonTest checks that.
 */
public final class Json {

    /** Kept as text until its type is known: a seed is a long, which a double can't always hold. */
    private record Num(String text) {}

    private static final Map<Class<?>, Field[]> FIELDS = new HashMap<>();

    /** The browser's own number to text is many times faster than the converted Java one: WebSolver sets it. */
    static DoubleFunction<String> numberToText = Double::toString;

    private final String text;
    private int at = 0;

    private Json(String text) {
        this.text = text;
    }

    // --- Writing ---

    public static String write(Object value) {
        StringBuilder out = new StringBuilder();
        write(value, out);
        return out.toString();
    }

    private static void write(Object value, StringBuilder out) {
        if (value instanceof Double number) {
            out.append(numberToText.apply(number));
        } else if (value == null || value instanceof Number || value instanceof Boolean) {
            out.append(value);
        } else if (value instanceof String string) {
            writeString(string, out);
        } else if (value instanceof Enum<?> constant) {
            writeString(constant.name(), out);
        } else if (value instanceof double[] numbers) {
            out.append('[');
            for (int i = 0; i < numbers.length; i++) {
                if (i > 0) out.append(',');
                out.append(numberToText.apply(numbers[i]));
            }
            out.append(']');
        } else if (value instanceof List<?> list) {
            out.append('[');
            boolean first = true;
            for (Object item : list) {
                if (!first) out.append(',');
                first = false;
                write(item, out);
            }
            out.append(']');
        } else {
            writeObject(value, out);
        }
    }

    /** All its fields, without the ones that are null. */
    private static void writeObject(Object value, StringBuilder out) {
        out.append('{');
        boolean first = true;
        for (Field field : fieldsOf(value.getClass())) {
            Object fieldValue;
            try {
                fieldValue = field.get(value);
            } catch (IllegalAccessException e) {
                throw new IllegalStateException(e);
            }
            if (fieldValue == null) continue;
            if (!first) out.append(',');
            first = false;
            writeString(field.getName(), out);
            out.append(':');
            write(fieldValue, out);
        }
        out.append('}');
    }

    private static void writeString(String string, StringBuilder out) {
        out.append('"');
        for (int i = 0; i < string.length(); i++) {
            char c = string.charAt(i);
            if (c == '"' || c == '\\') {
                out.append('\\').append(c);
            } else if (c < ' ') {
                String hex = Integer.toHexString(c);
                out.append("\\u").append("0000", 0, 4 - hex.length()).append(hex);
            } else {
                out.append(c);
            }
        }
        out.append('"');
    }

    // --- Reading ---

    /** Objects become maps and arrays lists; {@link #convert} turns those into our own types. */
    public static Object parse(String text) {
        Json json = new Json(text);
        Object value = json.value();
        json.skipSpaces();
        if (json.at != text.length()) throw json.error("the end");
        return value;
    }

    private Object value() {
        skipSpaces();
        char c = at < text.length() ? text.charAt(at) : 0;
        if (c == '{') return object();
        if (c == '[') return array();
        if (c == '"') return string();
        int start = at;
        while (at < text.length() && ",]} \t\r\n".indexOf(text.charAt(at)) < 0) at++;
        String word = text.substring(start, at);
        return switch (word) {
            case "" -> throw error("a value");
            case "null" -> null;
            case "true" -> true;
            case "false" -> false;
            default -> new Num(word);
        };
    }

    private Map<String, Object> object() {
        Map<String, Object> result = new LinkedHashMap<>();
        expect('{');
        if (tryTake('}')) return result;
        do {
            skipSpaces();
            String key = string();
            expect(':');
            result.put(key, value());
        } while (tryTake(','));
        expect('}');
        return result;
    }

    private List<Object> array() {
        List<Object> result = new ArrayList<>();
        expect('[');
        if (tryTake(']')) return result;
        do {
            result.add(value());
        } while (tryTake(','));
        expect(']');
        return result;
    }

    private String string() {
        expect('"');
        StringBuilder result = new StringBuilder();
        while (true) {
            if (at >= text.length()) throw error("\"");
            char c = text.charAt(at++);
            if (c == '"') return result.toString();
            if (c != '\\') {
                result.append(c);
                continue;
            }
            if (at >= text.length()) throw error("an escaped character");
            char escaped = text.charAt(at++);
            switch (escaped) {
                case 'n' -> result.append('\n');
                case 't' -> result.append('\t');
                case 'r' -> result.append('\r');
                case 'b' -> result.append('\b');
                case 'f' -> result.append('\f');
                case 'u' -> {
                    result.append((char) Integer.parseInt(text.substring(at, at + 4), 16));
                    at += 4;
                }
                default -> result.append(escaped);
            }
        }
    }

    private void skipSpaces() {
        while (at < text.length() && text.charAt(at) <= ' ') at++;
    }

    private boolean tryTake(char c) {
        skipSpaces();
        if (at >= text.length() || text.charAt(at) != c) return false;
        at++;
        return true;
    }

    private void expect(char c) {
        if (!tryTake(c)) throw error("'" + c + "'");
    }

    private IllegalArgumentException error(String expected) {
        return new IllegalArgumentException("Expected " + expected + " at character " + at);
    }

    // --- Turning what was read into our own types ---

    public static <T> T convert(Object parsed, Class<T> type) {
        @SuppressWarnings("unchecked") T result = (T) convert(parsed, (Type) type);
        return result;
    }

    private static Object convert(Object parsed, Type type) {
        if (type instanceof ParameterizedType generic) {
            if (parsed == null) return null;
            if (generic.getRawType() != List.class) throw new IllegalArgumentException("Can't read a " + type);
            List<Object> result = new ArrayList<>();
            for (Object item : (List<?>) parsed) result.add(convert(item, generic.getActualTypeArguments()[0]));
            return result;
        }

        Class<?> wanted = (Class<?>) type;
        if (parsed == null) {
            if (wanted == double.class) return 0.0;
            if (wanted == int.class) return 0;
            if (wanted == long.class) return 0L;
            if (wanted == boolean.class) return false;
            return null;
        }
        if (parsed instanceof Num number) {
            if (wanted == double.class || wanted == Double.class) return Double.parseDouble(number.text);
            if (wanted == int.class) return Integer.parseInt(number.text);
            if (wanted == long.class) return Long.parseLong(number.text);
        }
        if (parsed instanceof Boolean || parsed instanceof String && wanted == String.class) return parsed;
        if (parsed instanceof String name && wanted.isEnum()) {
            for (Object constant : wanted.getEnumConstants()) {
                if (((Enum<?>) constant).name().equals(name)) return constant;
            }
            return null;
        }
        if (parsed instanceof Map<?, ?> object) return create(object, wanted == Obstacle.class ? obstacleType(object) : wanted);
        throw new IllegalArgumentException("Can't read a " + wanted.getSimpleName() + " from " + parsed);
    }

    private static Class<?> obstacleType(Map<?, ?> obstacle) {
        Object type = obstacle.get("type");
        if ("CIRCLE".equals(type)) return CircleObstacle.class;
        if ("POLYGON".equals(type)) return PolygonObstacle.class;
        throw new IllegalArgumentException("Unknown obstacle type: " + type);
    }

    /** With the constructor that takes every field in order, as records have; else an empty one, filling the fields. */
    private static Object create(Map<?, ?> values, Class<?> type) {
        Field[] fields = fieldsOf(type);
        Object[] args = new Object[fields.length];
        Class<?>[] argTypes = new Class<?>[fields.length];
        for (int i = 0; i < fields.length; i++) {
            args[i] = convert(values.get(fields[i].getName()), fields[i].getGenericType());
            argTypes[i] = fields[i].getType();
        }

        try {
            Constructor<?> empty = null;
            for (Constructor<?> constructor : type.getDeclaredConstructors()) {
                if (Arrays.equals(constructor.getParameterTypes(), argTypes)) {
                    constructor.setAccessible(true);
                    return constructor.newInstance(args);
                }
                if (constructor.getParameterCount() == 0) empty = constructor;
            }
            if (empty == null) throw new IllegalArgumentException("Can't make a " + type.getSimpleName());
            empty.setAccessible(true);
            Object result = empty.newInstance();
            for (int i = 0; i < fields.length; i++) {
                // What is not sent keeps its default
                if (values.containsKey(fields[i].getName())) fields[i].set(result, args[i]);
            }
            return result;
        } catch (ReflectiveOperationException e) {
            throw new IllegalStateException("Can't make a " + type.getSimpleName(), e);
        }
    }

    /** The fields that are data, its superclass's first. */
    private static synchronized Field[] fieldsOf(Class<?> type) {
        Field[] known = FIELDS.get(type);
        if (known != null) return known;

        List<Field> fields = new ArrayList<>();
        if (type.getSuperclass() != null) fields.addAll(Arrays.asList(fieldsOf(type.getSuperclass())));
        for (Field field : type.getDeclaredFields()) {
            if (Modifier.isStatic(field.getModifiers()) || Modifier.isTransient(field.getModifiers())) continue;
            field.setAccessible(true);
            fields.add(field);
        }
        Field[] result = fields.toArray(new Field[0]);
        FIELDS.put(type, result);
        return result;
    }
}
