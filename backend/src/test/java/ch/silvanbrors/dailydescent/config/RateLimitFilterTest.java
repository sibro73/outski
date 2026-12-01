package ch.silvanbrors.dailydescent.config;

import static org.junit.jupiter.api.Assertions.assertEquals;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

class RateLimitFilterTest {

    @Test
    void eleventhSignupFromSameIpWithinAnHourIsRefused() throws Exception {
        RateLimitFilter filter = new RateLimitFilter(true);
        for (int i = 0; i < 10; i++) {
            assertEquals(200, signup(filter, "1.2.3.4"));
        }
        assertEquals(429, signup(filter, "1.2.3.4"));
        assertEquals(200, signup(filter, "5.6.7.8"));
    }

    private static int signup(RateLimitFilter filter, String ip) throws Exception {
        MockHttpServletRequest request = new MockHttpServletRequest("POST", "/api/players");
        request.setServletPath("/api/players"); // what the container derives from the URI
        request.setRemoteAddr(ip);
        MockHttpServletResponse response = new MockHttpServletResponse();
        filter.doFilter(request, response, new MockFilterChain());
        return response.getStatus();
    }
}
