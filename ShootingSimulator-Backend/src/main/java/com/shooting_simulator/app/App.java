package com.shooting_simulator.app;

import com.shooting_simulator.SimulatorServer;

import java.io.IOException;
import java.net.InetSocketAddress;
import java.net.Socket;
import java.util.concurrent.TimeUnit;

/**
 * The whole app in one program: runs the solver, serves the built page and opens it, and stops a few seconds after its
 * last window closes. This is what Start-App.bat runs; {@code npm run dev} runs only {@link SimulatorServer}.
 */
public class App {

    /** Vite's port too: the browser keeps the saved settings and shots per address, so both must open the same one. */
    private static final int PAGE_PORT = 5173;
    private static final int SOLVER_PORT = 8080;
    private static final String URL = "http://localhost:" + PAGE_PORT;

    /** Long enough for a refresh, which closes the page and opens it again. */
    private static final long CLOSED_FOR = TimeUnit.SECONDS.toNanos(5);

    public static void main(String[] args) throws Exception {
        boolean openWindow = args.length == 0 || !args[0].equals("--no-window");

        if (PageServer.isRunning(PAGE_PORT)) {
            System.out.println("The app is already running, opening another window.");
            if (openWindow) AppWindow.open(URL);
            return;
        }
        for (int port : new int[]{PAGE_PORT, SOLVER_PORT}) {
            if (isInUse(port)) {
                System.err.println("Port " + port + " is used by another program. If \"npm run dev\" is open, close it first.");
                System.exit(1);
            }
        }

        SimulatorServer solver = new SimulatorServer(new InetSocketAddress("localhost", SOLVER_PORT));
        // The page is on this computer: nothing can get lost on the way, and a check would cut the page off after sleep
        solver.setConnectionLostTimeout(0);
        solver.start();

        IdleWatch idle = new IdleWatch(CLOSED_FOR);
        new PageServer(PAGE_PORT, () -> idle.used(System.nanoTime())).start();

        System.out.println("Running at " + URL);
        System.out.println("Close the app's window, or this one, to stop it.");
        if (openWindow) AppWindow.open(URL);

        while (!idle.isIdle(!solver.getConnections().isEmpty(), System.nanoTime())) {
            Thread.sleep(500);
        }
        System.out.println("The app's window was closed, stopping.");
        System.exit(0);
    }

    /** Checks both addresses "localhost" can mean: Vite listens on the IPv6 one, where we would not collide with it. */
    private static boolean isInUse(int port) {
        for (String address : new String[]{"127.0.0.1", "::1"}) {
            try (Socket socket = new Socket()) {
                socket.connect(new InetSocketAddress(address, port), 500);
                return true;
            } catch (IOException ignored) {
                // Nobody listens there
            }
        }
        return false;
    }
}
