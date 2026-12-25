package com.shooting_simulator.simulation.obstacles;

import com.shooting_simulator.util.math.geometry.Translation2d;
import lombok.ToString;

import java.util.List;

@ToString
public class PolygonObstacle extends Obstacle {
    private final List<Translation2d> vertices;

    private record Bounds(double minX, double maxX, double minY, double maxY) {}

    // Gson skips the constructor, so this is calculated when first needed (transient: Gson leaves it alone). It is set
    // all at once, because many threads simulate shots around the same obstacle.
    private transient volatile Bounds bounds;

    public PolygonObstacle(String id, String name, List<Translation2d> vertices) {
        super(id, name);
        this.vertices = vertices;
    }

    private Bounds bounds() {
        Bounds result = this.bounds;
        if (result == null) {
            double minX = Double.MAX_VALUE, maxX = -Double.MAX_VALUE, minY = Double.MAX_VALUE, maxY = -Double.MAX_VALUE;
            for (Translation2d v : this.vertices) {
                minX = Math.min(minX, v.getX());
                maxX = Math.max(maxX, v.getX());
                minY = Math.min(minY, v.getY());
                maxY = Math.max(maxY, v.getY());
            }
            result = new Bounds(minX, maxX, minY, maxY);
            this.bounds = result;
        }
        return result;
    }

    @Override
    public boolean isColliding(Translation2d start, Translation2d end) {
        if (vertices == null || vertices.size() < 3) return false; // Invalid polygon shape

        // 1. Fast-Fail Bounding Box
        double segMinX = Math.min(start.getX(), end.getX());
        double segMaxX = Math.max(start.getX(), end.getX());
        double segMinY = Math.min(start.getY(), end.getY());
        double segMaxY = Math.max(start.getY(), end.getY());

        Bounds box = bounds();
        if (segMaxX < box.minX || segMinX > box.maxX || segMaxY < box.minY || segMinY > box.maxY) {
            return false;
        }

        // 2. Check if the trajectory segment crosses any edge of the polygon
        int n = vertices.size();
        for (int i = 0, j = n - 1; i < n; j = i++) {
            Translation2d v1 = vertices.get(j);
            Translation2d v2 = vertices.get(i);

            if (segmentsIntersect(start.getX(), start.getY(), end.getX(), end.getY(),
                    v1.getX(), v1.getY(), v2.getX(), v2.getY())) {
                return true;
            }
        }

        // 3. Edge Case: Dropped straight into the polygon without crossing walls this tick.
        return isPointInside(start.getX(), start.getY());
    }

    private boolean segmentsIntersect(double p0x, double p0y, double p1x, double p1y,
                                      double p2x, double p2y, double p3x, double p3y) {
        double s1x = p1x - p0x;
        double s1y = p1y - p0y;
        double s2x = p3x - p2x;
        double s2y = p3y - p2y;

        double denominator = (-s2x * s1y + s1x * s2y);
        if (denominator == 0) return false; // Parallel

        double s = (-s1y * (p0x - p2x) + s1x * (p0y - p2y)) / denominator;
        double t = ( s2x * (p0y - p2y) - s2y * (p0x - p2x)) / denominator;

        return s >= 0 && s <= 1 && t >= 0 && t <= 1;
    }

    private boolean isPointInside(double px, double py) {
        boolean isInside = false;
        int n = vertices.size();
        for (int i = 0, j = n - 1; i < n; j = i++) {
            Translation2d vi = vertices.get(i);
            Translation2d vj = vertices.get(j);

            boolean intersect = ((vi.getY() > py) != (vj.getY() > py)) &&
                    (px < (vj.getX() - vi.getX()) * (py - vi.getY()) / (vj.getY() - vi.getY()) + vi.getX());
            if (intersect) isInside = !isInside;
        }
        return isInside;
    }
}