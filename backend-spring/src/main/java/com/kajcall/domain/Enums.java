package com.kajcall.domain;

/**
 * Small value enums shared by the entities. Kept in one file for readability;
 * each is a public static nested type (e.g. {@code Enums.WorkerStatus.ACTIVE}).
 */
public final class Enums {

    private Enums() {
    }

    public enum WorkerStatus { ACTIVE, BUSY, OFFLINE }

    /** LIVE = received & classified · MATCHED = workers ranked · SMS_DISPATCHED = alerts sent · COMPLETED = worker said YES. */
    public enum CallStatus { LIVE, NEEDS_REVIEW, MATCHED, SMS_DISPATCHED, COMPLETED }

    public enum RecipientRole { WORKER, CLIENT }

    public enum RoomStatus { RINGING, OFFERED, CONNECTED, ENDED }

    public enum CallLanguage {
        BANGLISH("Banglish"), BANGLA("Bangla"), ENGLISH("English");

        private final String label;

        CallLanguage(String label) {
            this.label = label;
        }

        public String label() {
            return label;
        }

        public static CallLanguage from(String raw) {
            if (raw == null) return BANGLISH;
            String v = raw.trim().toLowerCase();
            if (v.startsWith("en")) return ENGLISH;
            if (v.equals("bangla") || v.equals("bn") || v.equals("bengali")) return BANGLA;
            return BANGLISH;
        }
    }
}
