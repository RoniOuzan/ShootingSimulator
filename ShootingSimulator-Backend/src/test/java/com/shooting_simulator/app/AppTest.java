package com.shooting_simulator.app;

import org.junit.jupiter.api.Test;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.util.concurrent.atomic.AtomicInteger;

import static org.junit.jupiter.api.Assertions.*;

/** When the app stops by itself, and how it serves the page. Port 0 takes any free port, so a running app is no problem. */
class AppTest {

    @Test
    void stopsOnlyOnceTheLastWindowIsClosedForAWhile() {
        // System.nanoTime() may start anywhere, also below zero
        for (long start : new long[]{0, 1_000, -1_000, Long.MAX_VALUE - 50}) {
            IdleWatch idle = new IdleWatch(10);
            idle.used(start);
            assertFalse(idle.isIdle(false, start + 100), "no window has connected yet");

            assertFalse(idle.isIdle(true, start + 200));
            assertFalse(idle.isIdle(true, start + 5_000), "a window is open");
            assertFalse(idle.isIdle(false, start + 5_009), "just closed");

            idle.used(start + 5_009);
            assertFalse(idle.isIdle(false, start + 5_018), "refreshed");
            assertTrue(idle.isIdle(false, start + 5_019));
        }
    }

    @Test
    void servesOnlyThePage() throws Exception {
        AtomicInteger requests = new AtomicInteger();
        PageServer server = new PageServer(0, requests::incrementAndGet);
        server.start();
        try {
            assertTrue(PageServer.isRunning(server.getPort()));
            assertEquals(1, requests.get());

            for (String path : new String[]{"/missing.js", "/../com/shooting_simulator/app/App.class",
                    "/%2e%2e/com/shooting_simulator/app/App.class", "/..%5ccom%5cshooting_simulator%5capp%5cApp.class", "/assets/"}) {
                assertEquals(404, status(server, path), path);
            }
        } finally {
            server.stop();
        }
        assertFalse(PageServer.isRunning(server.getPort()));
    }

    private static int status(PageServer server, String path) throws Exception {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.getPort() + path)).build();
        return HttpClient.newHttpClient().send(request, HttpResponse.BodyHandlers.ofString()).statusCode();
    }
}
