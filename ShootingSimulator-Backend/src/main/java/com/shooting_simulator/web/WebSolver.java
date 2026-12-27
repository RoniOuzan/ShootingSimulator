package com.shooting_simulator.web;

import com.shooting_simulator.PacketHandler;
import com.shooting_simulator.json.DataPacket;
import org.teavm.jso.JSBody;
import org.teavm.jso.JSExport;
import org.teavm.jso.JSFunctor;
import org.teavm.jso.JSObject;

import java.util.Map;

/** The solver inside the browser: TeaVM turns this and everything it uses into JavaScript. */
public class WebSolver {

    @JSFunctor
    public interface Reply extends JSObject {
        void send(String message);
    }

    /** Takes the same messages as the WebSocket and answers with the same replies, before it returns. */
    @JSExport
    public static void handle(String message, Reply reply) {
        Json.numberToText = WebSolver::numberToText;
        Map<?, ?> request = (Map<?, ?>) Json.parse(message);
        DataPacket packet = Json.convert(request.get("data"), PacketHandler.packetType((String) request.get("type")));
        packet.handle((type, payload) ->
                reply.send("{\"type\":\"" + type + "\",\"data\":" + Json.write(payload) + "}"));
    }

    @JSBody(params = "number", script = "return '' + number;")
    private static native String numberToText(double number);

    public static void main(String[] args) {
        // Nothing to start: the page calls handle
    }
}
