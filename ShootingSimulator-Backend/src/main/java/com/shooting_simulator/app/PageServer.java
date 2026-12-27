package com.shooting_simulator.app;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.Executors;

/** Serves the built page, which the build puts in the jar under /page. Only this computer can reach it. */
class PageServer {

    /** Answers who is listening, so a second start opens a window instead of failing on the busy port. */
    private static final String NAME_PATH = "/app-name";
    private static final String NAME = "shooting-simulator";

    private static final Map<String, String> CONTENT_TYPES = Map.of(
            "html", "text/html; charset=utf-8",
            "js", "text/javascript; charset=utf-8",
            "css", "text/css; charset=utf-8",
            "svg", "image/svg+xml",
            "png", "image/png");

    private final HttpServer server;
    private final Runnable onRequest;

    PageServer(int port, Runnable onRequest) throws IOException {
        this.onRequest = onRequest;
        this.server = HttpServer.create(new InetSocketAddress(InetAddress.getByName("127.0.0.1"), port), 0);
        this.server.setExecutor(Executors.newFixedThreadPool(4));
        this.server.createContext("/", this::handle);
    }

    void start() {
        server.start();
    }

    void stop() {
        server.stop(0);
    }

    int getPort() {
        return server.getAddress().getPort();
    }

    static boolean isRunning(int port) {
        HttpRequest request = HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + port + NAME_PATH))
                .timeout(Duration.ofSeconds(2)).build();
        try {
            HttpClient client = HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(1)).build();
            return NAME.equals(client.send(request, HttpResponse.BodyHandlers.ofString()).body());
        } catch (IOException e) {
            return false;
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            return false;
        }
    }

    private void handle(HttpExchange exchange) throws IOException {
        try (exchange) {
            onRequest.run();
            String path = exchange.getRequestURI().getPath();
            if (path.equals(NAME_PATH)) {
                send(exchange, 200, "text/plain", NAME.getBytes(StandardCharsets.UTF_8));
                return;
            }

            byte[] file = read(path.equals("/") ? "/index.html" : path);
            if (file == null) {
                send(exchange, 404, "text/plain", "Not found".getBytes(StandardCharsets.UTF_8));
                return;
            }
            // Always ask again, or the browser could show the old page after an update
            exchange.getResponseHeaders().set("Cache-Control", "no-cache");
            String type = path.equals("/") ? "html" : path.substring(path.lastIndexOf('.') + 1);
            send(exchange, 200, CONTENT_TYPES.getOrDefault(type, "application/octet-stream"), file);
        }
    }

    /** The file's bytes, or null if the page has no such file. */
    private static byte[] read(String path) throws IOException {
        if (path.contains("..") || path.contains("\\") || path.endsWith("/")) return null;
        try (InputStream in = PageServer.class.getResourceAsStream("/page" + path)) {
            return in == null ? null : in.readAllBytes();
        }
    }

    private static void send(HttpExchange exchange, int status, String contentType, byte[] body) throws IOException {
        exchange.getResponseHeaders().set("Content-Type", contentType);
        if (exchange.getRequestMethod().equals("HEAD")) {
            exchange.sendResponseHeaders(status, -1);
            return;
        }
        exchange.sendResponseHeaders(status, body.length);
        exchange.getResponseBody().write(body);
    }
}
