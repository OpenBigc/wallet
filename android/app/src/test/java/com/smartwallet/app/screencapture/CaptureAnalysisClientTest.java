package com.smartwallet.app.screencapture;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertThrows;
import static org.junit.Assert.assertTrue;

import com.smartwallet.app.data.WalletDefaults;
import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.nio.charset.StandardCharsets;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class CaptureAnalysisClientTest {
    private static HttpURLConnection response(InputStream stream) {
        return new HttpURLConnection(null) {
            @Override public InputStream getInputStream() { return stream; }
            @Override public InputStream getErrorStream() { return stream; }
            @Override public void disconnect() {}
            @Override public boolean usingProxy() { return false; }
            @Override public void connect() {}
        };
    }

    private static String read(String body, int status) throws IOException {
        return CaptureAnalysisClient.readResponseBody(
            response(new ByteArrayInputStream(body.getBytes(StandardCharsets.UTF_8))), status);
    }

    @Test
    public void acceptsExactCharacterLimitAndRejectsOneMoreForBothStatuses() throws IOException {
        String exact = "中\n" + "a".repeat(2 * 1024 * 1024 - 2);
        assertEquals(exact, read(exact, 200));
        assertEquals("", read(exact, 500));
        for (int status : new int[] {200, 500}) {
            CaptureAnalysisClient.ResponseTooLargeException error = assertThrows(
                CaptureAnalysisClient.ResponseTooLargeException.class, () -> read(exact + "中", status));
            assertEquals(status, error.httpStatus);
            assertTrue(error.getMessage().contains("响应过大"));
        }
    }

    @Test
    public void keepsOnlyCompleteSmallErrorsAndPropagatesInterruptedReads() throws IOException {
        assertEquals("错误", read("错误", 400));
        assertEquals("", read("x".repeat(4097), 400));
        InputStream interrupted = new InputStream() {
            int remaining = 100;
            @Override public int read() throws IOException {
                if (remaining-- > 0) return 'x';
                throw new IOException("interrupted");
            }
        };
        assertThrows(IOException.class, () -> CaptureAnalysisClient.readResponseBody(response(interrupted), 200));
    }

    @Test
    public void combinedPromptShowsCompleteExamplesWhenUsingSavedDefault() throws Exception {
        JSONArray categories = new JSONArray().put(
            new JSONObject().put("id", "food").put("name", "餐饮").put("type", "expense")
        );
        String prompt = new CaptureAnalysisClient().buildCombinedPrompt(categories, WalletDefaults.defaultLlmConfig());

        Matcher examples = Pattern.compile("^返回示例：(.+)$", Pattern.MULTILINE).matcher(prompt);
        assertTrue(examples.find());
        JSONObject bookkeeping = new JSONObject(examples.group(1));
        assertEquals("bookkeeping", bookkeeping.getString("kind"));
        assertEquals("expense", bookkeeping.getString("transactionType"));
        assertFalse(bookkeeping.has("holdings"));
        assertFalse(bookkeeping.has("merchantName"));
        assertFalse(bookkeeping.has("summary"));
        assertEquals("示例商家 · 午餐", bookkeeping.getString("note"));
        assertTrue(bookkeeping.has("pickupCode"));
        assertTrue(prompt.contains("note 是唯一摘要"));

        assertTrue(examples.find());
        JSONObject asset = new JSONObject(examples.group(1));
        assertEquals("asset", asset.getString("kind"));
        assertEquals(1, asset.getJSONArray("holdings").length());
        assertFalse(asset.has("transactionType"));
        assertFalse(examples.find());

        assertTrue(prompt.contains("food:餐饮"));
        assertFalse(prompt.contains("返回格式固定为"));
    }
}
