package com.bygrind.meshchat;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

import javax.crypto.Cipher;
import javax.crypto.spec.GCMParameterSpec;
import javax.crypto.spec.SecretKeySpec;

public final class NativeBandCrypto {
    private static final Map<String, String> PRESET_SEEDS = new HashMap<>();

    static {
        PRESET_SEEDS.put("band-01", "bygrind::mesh-chat::band-cipher::band-01::ch-1::462.5625 MHz");
        PRESET_SEEDS.put("band-02", "bygrind::mesh-chat::band-cipher::band-02::ch-2::462.5875 MHz");
        PRESET_SEEDS.put("band-03", "bygrind::mesh-chat::band-cipher::band-03::ch-3::462.6125 MHz");
        PRESET_SEEDS.put("band-04", "bygrind::mesh-chat::band-cipher::band-04::ch-4::462.6375 MHz");
        PRESET_SEEDS.put("band-05", "bygrind::mesh-chat::band-cipher::band-05::ch-5::462.6625 MHz");
        PRESET_SEEDS.put("band-06", "bygrind::mesh-chat::band-cipher::band-06::ch-6::462.6875 MHz");
    }

    private NativeBandCrypto() {}

    public static Map<String, String> buildPrivateBandSeeds(String privateBandsJson) {
        Map<String, String> map = new HashMap<>();
        if (privateBandsJson == null || privateBandsJson.isEmpty()) {
            return map;
        }
        try {
            JSONArray arr = new JSONArray(privateBandsJson);
            for (int i = 0; i < arr.length(); i++) {
                JSONObject item = arr.optJSONObject(i);
                if (item == null) continue;
                String bandId = item.optString("bandId", "");
                String shortName = item.optString("shortName", "");
                String password = item.optString("password", "");
                if (!bandId.isEmpty() && !shortName.isEmpty() && !password.isEmpty()) {
                    String seed = "bygrind::mesh-chat::priv-cipher::"
                        + bandId
                        + "::"
                        + shortName.toLowerCase(Locale.ROOT)
                        + "::"
                        + password;
                    map.put(bandId, seed);
                }
            }
        } catch (Exception ignored) {
            // Ignore malformed private bands JSON
        }
        return map;
    }

    public static String decryptPacketPayload(
        JSONObject packetObj,
        String expectedBandId,
        Map<String, String> privateBandSeeds
    ) {
        if (packetObj == null || expectedBandId == null) return null;
        String packetBandId = packetObj.optString("bandId", "");
        if (!expectedBandId.equals(packetBandId)) {
            return null;
        }

        boolean encrypted = packetObj.optBoolean("encrypted", false);
        if (!encrypted) {
            String plain = packetObj.optString("plainPayload", "");
            return plain.isEmpty() ? null : plain;
        }

        String ivB64 = packetObj.optString("iv", "");
        String cipherB64 = packetObj.optString("ciphertext", "");
        if (ivB64.isEmpty() || cipherB64.isEmpty()) {
            return null;
        }

        String seedText = PRESET_SEEDS.get(packetBandId);
        if (seedText == null && privateBandSeeds != null) {
            seedText = privateBandSeeds.get(packetBandId);
        }
        if (seedText == null) {
            return null;
        }

        try {
            MessageDigest md = MessageDigest.getInstance("SHA-256");
            byte[] keyBytes = md.digest(seedText.getBytes(StandardCharsets.UTF_8));
            SecretKeySpec keySpec = new SecretKeySpec(keyBytes, "AES");

            byte[] ivBytes = Base64.decode(ivB64, Base64.DEFAULT);
            byte[] cipherBytes = Base64.decode(cipherB64, Base64.DEFAULT);

            Cipher cipher = Cipher.getInstance("AES/GCM/NoPadding");
            GCMParameterSpec gcmSpec = new GCMParameterSpec(128, ivBytes);
            cipher.init(Cipher.DECRYPT_MODE, keySpec, gcmSpec);

            byte[] plainBytes = cipher.doFinal(cipherBytes);
            return new String(plainBytes, StandardCharsets.UTF_8);
        } catch (Exception ignored) {
            return null;
        }
    }
}
