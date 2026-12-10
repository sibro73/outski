package ch.silvanbrors.dailydescent.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import java.io.IOException;
import java.net.InetAddress;
import java.net.UnknownHostException;
import java.util.HexFormat;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.TimeUnit;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;

/**
 * Requests per client IP and fixed time window, kept in memory (fine for a single server instance).
 * Behind a reverse proxy set FORWARD_HEADERS_STRATEGY=native, otherwise all players share the proxy's IP.
 */
@Component
public class RateLimitFilter extends OncePerRequestFilter {

    private record Limit(String name, int max, long windowMs) {
    }

    private static final Limit SIGNUP = new Limit("signup", 10, TimeUnit.HOURS.toMillis(1));
    private static final Limit RENAME = new Limit("rename", 20, TimeUnit.HOURS.toMillis(1));
    private static final Limit RUNS = new Limit("runs", 300, TimeUnit.MINUTES.toMillis(10));
    private static final Limit SHOP = new Limit("shop", 120, TimeUnit.MINUTES.toMillis(10));
    private static final Limit ADMIN = new Limit("admin", 30, TimeUnit.MINUTES.toMillis(10));
    private static final Limit FRIENDS = new Limit("friends", 40, TimeUnit.MINUTES.toMillis(10)); // also against guessing friend codes
    private static final Limit LOGIN = new Limit("login", 10, TimeUnit.HOURS.toMillis(1)); // mails cost, and against guessing links
    private static final Limit READ = new Limit("read", 120, TimeUnit.MINUTES.toMillis(1));
    private static final long LONGEST_WINDOW_MS = TimeUnit.HOURS.toMillis(1);

    /** key "limit|ip" → {window start, count} */
    private final Map<String, long[]> windows = new ConcurrentHashMap<>();
    private final boolean enabled;

    public RateLimitFilter(@Value("${dd.rate-limit.enabled:true}") boolean enabled) {
        this.enabled = enabled;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !enabled || !request.getServletPath().startsWith("/api/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        // servlet path, not the raw URI: decoded and without ;params, i.e. what the controllers are matched against
        Limit limit = limitFor(request.getMethod(), request.getServletPath());
        if (limit != null && !allow(limit, client(request.getRemoteAddr()))) {
            response.setStatus(429);
            response.setContentType("application/json");
            response.getWriter().write("{\"message\":\"Too many requests, try again later\"}");
            return;
        }
        chain.doFilter(request, response);
    }

    private static Limit limitFor(String method, String uri) {
        if (uri.startsWith("/api/admin/")) return ADMIN; // also against guessing the admin token
        if (method.equals("POST") && uri.equals("/api/players")) return SIGNUP;
        if (method.equals("POST") && (uri.equals("/api/auth/link") || uri.equals("/api/auth/verify"))) return LOGIN;
        if (method.equals("PUT") && uri.equals("/api/players/me")) return RENAME;
        if ((method.equals("POST") && uri.equals("/api/players/me/items")) || (method.equals("PUT") && uri.equals("/api/players/me/loadout"))) return SHOP;
        if (method.equals("POST") && uri.startsWith("/api/runs/")) return RUNS;
        if (!method.equals("GET") && uri.startsWith("/api/friends")) return FRIENDS;
        if (method.equals("GET")) return READ;
        return null;
    }

    /** IPv6 clients usually own a whole /64, so they are counted per /64 rather than per address. */
    private static String client(String ip) {
        if (!ip.contains(":")) return ip;
        try { // an IP literal, so no DNS lookup
            byte[] b = InetAddress.getByName(ip).getAddress();
            return b.length == 16 ? HexFormat.of().formatHex(b, 0, 8) + "/64" : ip;
        } catch (UnknownHostException e) {
            return ip;
        }
    }

    private boolean allow(Limit limit, String ip) {
        long now = System.currentTimeMillis();
        long[] w = windows.compute(limit.name() + "|" + ip, (k, old) -> {
            if (old == null || now - old[0] >= limit.windowMs()) return new long[] {now, 1};
            old[1]++;
            return old;
        });
        return w[1] <= limit.max();
    }

    @Scheduled(fixedRate = 10, timeUnit = TimeUnit.MINUTES)
    void forgetOldWindows() {
        long now = System.currentTimeMillis();
        windows.values().removeIf(w -> now - w[0] >= LONGEST_WINDOW_MS);
    }
}
