package com.kajcall.domain;

import java.util.Arrays;
import java.util.Locale;

/**
 * The six trades every ML checkpoint was trained on. {@link #key()} is the
 * canonical ML label (and DB value); {@link #display()} is what the React UI shows.
 */
public enum Trade {
    CARPENTRY("carpentry", "Carpenter", "কাঠমিস্ত্রি"),
    ELECTRICAL("electrical", "Electrician", "ইলেকট্রিশিয়ান"),
    GENERAL_LABOR("general_labor", "General Labor", "সাধারণ কর্মী"),
    MASONRY("masonry", "Mason", "রাজমিস্ত্রি"),
    PAINTING("painting", "Painter", "পেইন্টার"),
    PLUMBING("plumbing", "Plumber", "প্লাম্বার");

    private final String key;
    private final String display;
    private final String bangla;

    Trade(String key, String display, String bangla) {
        this.key = key;
        this.display = display;
        this.bangla = bangla;
    }

    public String key() {
        return key;
    }

    public String display() {
        return display;
    }

    public String bangla() {
        return bangla;
    }

    /** Lenient parser: accepts ML keys, UI display names, enum names and loose text. */
    public static Trade from(String raw) {
        if (raw == null || raw.isBlank()) {
            return GENERAL_LABOR;
        }
        String v = raw.trim().toLowerCase(Locale.ROOT).replace(' ', '_');
        return Arrays.stream(values())
                .filter(t -> t.key.equals(v) || t.name().equalsIgnoreCase(v)
                        || t.display.toLowerCase(Locale.ROOT).replace(' ', '_').equals(v))
                .findFirst()
                .orElseGet(() -> {
                    if (v.contains("carp") || v.contains("kath") || v.contains("wood")) return CARPENTRY;
                    if (v.contains("electr")) return ELECTRICAL;
                    if (v.contains("plumb")) return PLUMBING;
                    if (v.contains("paint")) return PAINTING;
                    if (v.contains("mason") || v.contains("rajmistri")) return MASONRY;
                    return GENERAL_LABOR;
                });
    }
}
