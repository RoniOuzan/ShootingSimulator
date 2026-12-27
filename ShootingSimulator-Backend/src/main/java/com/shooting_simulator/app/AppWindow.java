package com.shooting_simulator.app;

import java.awt.Desktop;
import java.io.IOException;
import java.net.URI;
import java.nio.file.Files;
import java.nio.file.Path;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/** Opens the page in a window of its own, without tabs, in Chrome or Edge; else in the default browser. */
class AppWindow {

    static void open(String url) {
        try {
            for (String browser : new String[]{"chrome.exe", "msedge.exe"}) {
                String path = findBrowser(browser);
                if (path != null) {
                    new ProcessBuilder(path, "--app=" + url)
                            .redirectOutput(ProcessBuilder.Redirect.DISCARD)
                            .redirectError(ProcessBuilder.Redirect.DISCARD)
                            .start();
                    return;
                }
            }
            Desktop.getDesktop().browse(URI.create(url));
        } catch (IOException | RuntimeException e) {
            System.err.println("Could not open a browser. Open " + url + " yourself.");
        }
    }

    /** Where Windows has the browser registered (the same place "start chrome" looks), or null if it is not installed. */
    private static String findBrowser(String exe) throws IOException {
        if (!System.getProperty("os.name").startsWith("Windows")) return null;

        for (String root : new String[]{"HKCU", "HKLM"}) {
            Process query = new ProcessBuilder("reg", "query",
                    root + "\\SOFTWARE\\Microsoft\\Windows\\CurrentVersion\\App Paths\\" + exe, "/ve")
                    .redirectErrorStream(true).start();
            Matcher path = Pattern.compile("REG_SZ\\s+\"?([^\"\\r\\n]+)").matcher(new String(query.getInputStream().readAllBytes()));
            if (path.find() && Files.exists(Path.of(path.group(1).trim()))) return path.group(1).trim();
        }
        return null;
    }
}
