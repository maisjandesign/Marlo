package com.marlo.liquid;

import android.content.SharedPreferences;
import android.util.Base64;

import java.nio.charset.StandardCharsets;
import java.security.GeneralSecurityException;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.Arrays;
import java.util.Locale;

import javax.crypto.SecretKeyFactory;
import javax.crypto.spec.PBEKeySpec;

final class ParentAuth {
    private static final int ATTEMPTS = 5;
    private static final long COOLDOWN_MS = 60_000L;
    private static final SecureRandom RANDOM = new SecureRandom();
    private final SharedPreferences prefs;

    ParentAuth(SharedPreferences prefs) {
        this.prefs = prefs;
    }

    boolean enrolled() {
        return prefs.contains("pin_hash") || prefs.contains("pin");
    }

    boolean needsUpgrade() {
        return !prefs.contains("pin_hash") || !hasRecovery();
    }

    boolean hasRecovery() {
        return prefs.contains("recovery_hash");
    }

    long waitSeconds() {
        long wait = prefs.getLong("auth_until", 0) - System.currentTimeMillis();
        return Math.min(COOLDOWN_MS, Math.max(0, wait) + 999) / 1000;
    }

    boolean verify(String input, boolean recovery) {
        if (waitSeconds() > 0) return false;
        if (recovery) input = input.replace("-", "").replaceAll("\\s+", "").toUpperCase(Locale.ROOT);
        String saved = prefs.getString(recovery ? "recovery_hash" : "pin_hash", "");
        boolean match;
        if (recovery) {
            match = input.matches("[0-9A-F]{16}") && equal(saved, digest(input));
        } else if (prefs.contains("pin_hash")) {
            match = input.matches("[0-9]{4,8}") && equal(saved, hashPin(input, prefs.getString("pin_salt", "")));
        } else {
            match = input.matches("[0-9]{4}") && equal(prefs.getString("pin", ""), input);
        }

        SharedPreferences.Editor edit = prefs.edit();
        if (match) {
            edit.remove("auth_failures").remove("auth_until").apply();
        } else {
            int failures = prefs.getInt("auth_failures", 0) + 1;
            if (failures >= ATTEMPTS) {
                edit.remove("auth_failures").putLong("auth_until", System.currentTimeMillis() + COOLDOWN_MS);
            } else {
                edit.putInt("auth_failures", failures);
            }
            edit.apply();
        }
        return match;
    }

    String recoveryCode() {
        byte[] bytes = new byte[8];
        RANDOM.nextBytes(bytes);
        StringBuilder code = new StringBuilder(19);
        for (int i = 0; i < bytes.length; i++) {
            if (i > 0 && i % 2 == 0) code.append('-');
            code.append(String.format(Locale.ROOT, "%02X", bytes[i] & 0xff));
        }
        return code.toString();
    }

    boolean save(String pin, String recoveryCode) {
        byte[] salt = new byte[16];
        RANDOM.nextBytes(salt);
        String encodedSalt = Base64.encodeToString(salt, Base64.NO_WRAP);
        return prefs.edit()
                .putString("pin_salt", encodedSalt)
                .putString("pin_hash", hashPin(pin, encodedSalt))
                .putString("recovery_hash", digest(recoveryCode.replace("-", "")))
                .remove("pin")
                .remove("auth_failures")
                .remove("auth_until")
                .commit();
    }

    private static boolean equal(String first, String second) {
        return MessageDigest.isEqual(first.getBytes(StandardCharsets.UTF_8),
                second.getBytes(StandardCharsets.UTF_8));
    }

    private static String hashPin(String pin, String salt) {
        char[] characters = pin.toCharArray();
        PBEKeySpec spec = new PBEKeySpec(characters, Base64.decode(salt, Base64.NO_WRAP), 120_000, 256);
        try {
            byte[] hash = SecretKeyFactory.getInstance("PBKDF2WithHmacSHA256").generateSecret(spec).getEncoded();
            return Base64.encodeToString(hash, Base64.NO_WRAP);
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("PIN hashing unavailable", error);
        } finally {
            spec.clearPassword();
            Arrays.fill(characters, '\0');
        }
    }

    private static String digest(String value) {
        try {
            byte[] hash = MessageDigest.getInstance("SHA-256").digest(value.getBytes(StandardCharsets.UTF_8));
            return Base64.encodeToString(hash, Base64.NO_WRAP);
        } catch (GeneralSecurityException error) {
            throw new IllegalStateException("Recovery hashing unavailable", error);
        }
    }
}
