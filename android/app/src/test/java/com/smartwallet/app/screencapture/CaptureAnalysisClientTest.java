package com.smartwallet.app.screencapture;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.smartwallet.app.data.WalletDefaults;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import org.json.JSONArray;
import org.json.JSONObject;
import org.junit.Test;

public class CaptureAnalysisClientTest {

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
