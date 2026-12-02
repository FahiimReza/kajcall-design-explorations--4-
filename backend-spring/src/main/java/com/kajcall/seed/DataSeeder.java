package com.kajcall.seed;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;

import com.kajcall.domain.CallEvent;
import com.kajcall.domain.CallSession;
import com.kajcall.domain.Enums.CallLanguage;
import com.kajcall.domain.Enums.CallStatus;
import com.kajcall.domain.Enums.WorkerStatus;
import com.kajcall.domain.Trade;
import com.kajcall.domain.Worker;
import com.kajcall.matching.DhakaAreas;
import com.kajcall.repository.CallEventRepository;
import com.kajcall.repository.CallSessionRepository;
import com.kajcall.repository.SmsDispatchLogRepository;
import com.kajcall.repository.VoiceCallRoomRepository;
import com.kajcall.repository.WorkerRepository;
import jakarta.persistence.EntityManager;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.stereotype.Component;
import org.springframework.transaction.annotation.Transactional;

/**
 * Seeds a realistic Dhaka worker pool (all 6 trades, 9 areas) and a few hotline
 * calls — only when the tables are empty, so restarts never duplicate data.
 * The same initial data is restored by {@link #resetCalls()} (Admin Monitor → Reset → Reset Calls).
 */
@Component
public class DataSeeder implements ApplicationRunner {

    private static final Logger log = LoggerFactory.getLogger(DataSeeder.class);

    private record Seed(String code, String name, String phone, Trade trade, Trade secondary, String area,
                        int wage, double rating, int jobs, boolean available, String skills, String history,
                        double dLat, double dLon) {
    }

    private static final String GOOD = "completed_on_time,completed_on_time,completed_late,completed_on_time,completed_on_time,completed_on_time";
    private static final String OK = "completed_on_time,completed_late,completed_on_time,late_cancel,completed_on_time";
    private static final String RISKY = "completed_late,no_show,completed_on_time,late_cancel,completed_late";

    private static final List<Seed> WORKERS = List.of(
            // Electricians
            new Seed("W-101", "Sohel Rana", "01711-234801", Trade.ELECTRICAL, null, "Banani", 1350, 4.9, 184, true, "wiring_db_board,light_fan_fitting,ac_appliance_line,fault_troubleshooting", GOOD, 0.004, 0.003),
            new Seed("W-102", "Mizanur Rahman", "01819-554120", Trade.ELECTRICAL, null, "Gulshan", 1450, 4.8, 142, true, "wiring_db_board,light_fan_fitting", GOOD, -0.003, 0.004),
            new Seed("W-103", "Kamal Hossain", "01911-883214", Trade.ELECTRICAL, null, "Mirpur 10", 1150, 4.7, 96, true, "wiring_db_board,fault_troubleshooting", OK, 0.002, -0.004),
            new Seed("W-104", "Jahangir Alam", "01722-419082", Trade.ELECTRICAL, Trade.PLUMBING, "Uttara Sector 7", 1250, 4.6, 78, false, "water_tank_pump,fault_troubleshooting", OK, -0.004, 0.002),
            new Seed("W-105", "Abul Kalam", "01733-650218", Trade.ELECTRICAL, null, "Badda", 1200, 4.5, 61, true, "light_fan_fitting,ac_appliance_line", RISKY, 0.003, 0.002),
            // Plumbers
            new Seed("W-201", "Rafiqul Islam", "01711-234501", Trade.PLUMBING, null, "Dhanmondi", 1200, 4.9, 215, true, "leak_blockage_fix,water_tank_pump,sanitary_commode_basin", GOOD, 0.003, 0.002),
            new Seed("W-202", "Shahidul Haque", "01675-901223", Trade.PLUMBING, null, "Mohammadpur", 1100, 4.7, 119, true, "water_tank_pump,pipe_fitting", OK, -0.002, 0.003),
            new Seed("W-203", "Karim Uddin", "01812-304119", Trade.PLUMBING, null, "Banani", 1300, 4.6, 88, true, "sanitary_commode_basin,leak_blockage_fix,pipe_fitting", OK, -0.003, -0.002),
            new Seed("W-204", "Alamin Sheikh", "01918-720455", Trade.PLUMBING, null, "Bashundhara", 1400, 4.8, 104, false, "pipe_fitting,water_tank_pump", GOOD, 0.002, -0.003),
            new Seed("W-205", "Shafiq Mollah", "01744-318820", Trade.PLUMBING, null, "Motijheel", 1150, 4.4, 57, true, "leak_blockage_fix,pipe_fitting", RISKY, 0.002, 0.003),
            // General labour
            new Seed("W-301", "Faruk Ahmed", "01718-449012", Trade.GENERAL_LABOR, null, "Gulshan", 850, 4.8, 260, true, "shifting_moving,loading_unloading,material_handling", GOOD, 0.004, -0.002),
            new Seed("W-302", "Hasan Mahmud", "01914-772130", Trade.GENERAL_LABOR, null, "Gulshan", 900, 4.9, 198, true, "shifting_moving,loading_unloading", GOOD, -0.004, -0.003),
            new Seed("W-303", "Billal Hossain", "01755-120894", Trade.GENERAL_LABOR, Trade.MASONRY, "Motijheel", 800, 4.6, 132, true, "site_helper_cleaning,material_handling", OK, -0.002, -0.002),
            new Seed("W-304", "Jewel Rana", "01766-201547", Trade.GENERAL_LABOR, null, "Badda", 820, 4.5, 77, true, "loading_unloading,site_helper_cleaning", OK, -0.003, 0.003),
            // Painters
            new Seed("W-401", "Rubel Mia", "01720-984311", Trade.PAINTING, null, "Mirpur 10", 1150, 4.8, 151, true, "plastic_emulsion,putty_wall_prep,exterior_weathercoat,waterproofing", GOOD, -0.003, 0.003),
            new Seed("W-402", "Sajib Sheikh", "01815-612098", Trade.PAINTING, null, "Dhanmondi", 1250, 4.7, 109, true, "enamel_wood_metal,plastic_emulsion", OK, -0.002, -0.003),
            new Seed("W-403", "Tariqul Islam", "01921-330912", Trade.PAINTING, Trade.CARPENTRY, "Uttara Sector 7", 1100, 4.5, 74, true, "putty_wall_prep,enamel_wood_metal", OK, 0.003, -0.002),
            // Masons
            new Seed("W-501", "Nazrul Bepari", "01713-664290", Trade.MASONRY, null, "Mohammadpur", 1400, 4.9, 173, true, "tiles_fitting,plaster_finish,waterproofing", GOOD, 0.003, -0.002),
            new Seed("W-502", "Mosharraf Karim", "01824-509112", Trade.MASONRY, null, "Mirpur 10", 1300, 4.7, 128, true, "plaster_finish,tiles_fitting", OK, 0.004, 0.002),
            new Seed("W-503", "Delwar Hossain", "01730-881244", Trade.MASONRY, null, "Bashundhara", 1500, 4.8, 112, true, "tiles_fitting,marble_granite,plaster_finish", GOOD, -0.002, 0.004),
            new Seed("W-504", "Anwar Sarder", "01777-430961", Trade.MASONRY, null, "Gulshan", 1550, 4.6, 89, true, "plaster_finish,waterproofing", RISKY, 0.002, 0.002),
            // Carpenters
            new Seed("W-601", "Monir Hossain", "01712-845530", Trade.CARPENTRY, null, "Badda", 1500, 4.8, 141, true, "furniture_repair,door_frame_lock,cabinet_wardrobe", GOOD, 0.002, -0.003),
            new Seed("W-602", "Babul Mistri", "01823-907114", Trade.CARPENTRY, null, "Dhanmondi", 1450, 4.7, 98, true, "door_frame_lock,furniture_repair", OK, 0.004, 0.003),
            new Seed("W-603", "Sumon Ahmed", "01936-552871", Trade.CARPENTRY, null, "Mirpur 10", 1400, 4.6, 66, true, "cabinet_wardrobe,furniture_repair", OK, -0.004, 0.002),
            new Seed("W-604", "Liton Das", "01748-296603", Trade.CARPENTRY, Trade.PAINTING, "Banani", 1600, 4.9, 187, true, "cabinet_wardrobe,door_frame_lock,enamel_wood_metal", GOOD, 0.002, 0.004));

    private final WorkerRepository workers;
    private final CallSessionRepository calls;
    private final CallEventRepository events;
    private final SmsDispatchLogRepository smsLogs;
    private final VoiceCallRoomRepository rooms;
    private final EntityManager em;

    public DataSeeder(WorkerRepository workers, CallSessionRepository calls, CallEventRepository events,
                      SmsDispatchLogRepository smsLogs, VoiceCallRoomRepository rooms, EntityManager em) {
        this.workers = workers;
        this.calls = calls;
        this.events = events;
        this.smsLogs = smsLogs;
        this.rooms = rooms;
        this.em = em;
    }

    @Override
    @Transactional
    public void run(ApplicationArguments args) {
        if (workers.count() == 0) {
            for (Seed s : WORKERS) {
                Worker w = new Worker();
                w.setWorkerCode(s.code());
                w.setFullName(s.name());
                w.setPhoneNumber(s.phone());
                w.setPrimaryTrade(s.trade());
                w.setSecondaryTrade(s.secondary());
                w.setDailyWage(s.wage());
                w.setRating(s.rating());
                w.setVerified(true);
                w.setSkillTags(s.skills());
                applySeedState(w, s);
                workers.save(w);
            }
            log.info("Seeded {} Dhaka workers", WORKERS.size());
        }
        if (calls.count() == 0) {
            seedCalls();
        }
    }

    /** Position, availability, history and reliability exactly as seeded (used on first run and on reset). */
    private static void applySeedState(Worker w, Seed s) {
        DhakaAreas.Area a = DhakaAreas.resolve(s.area());
        w.setLatitude(a.lat() + s.dLat());
        w.setLongitude(a.lon() + s.dLon());
        w.setAreaLabel(a.label());
        w.setCompletedJobs(s.jobs());
        w.setAvailable(s.available());
        w.setStatus(s.available() ? WorkerStatus.ACTIVE : WorkerStatus.BUSY);
        w.setJobHistory(s.history());
        // Initial values; replaced by the HMM score the first time the ML ranker sees the worker.
        w.setReliabilityScore(GOOD.equals(s.history()) ? 0.78 : OK.equals(s.history()) ? 0.69 : 0.55);
    }

    /**
     * Initial calls, one per user-facing state: one live (MATCHED, mid-pipeline), two awaiting YES
     * (SMS_DISPATCHED), two completed with a real accepted worker, one held in the operator queue (NEEDS_REVIEW).
     */
    private void seedCalls() {
        seedCall("01712-900412", "Banani", CallLanguage.BANGLISH, "Bhai room er switchboard e spark kortese, urgent electrician lagbe",
                Trade.ELECTRICAL, 0.93, false, true, CallStatus.SMS_DISPATCHED, 1500, "switchboard|spark|electrician", 3,
                "W-101,W-102,W-105", null, 0.94);
        seedCall("01819-330021", "Dhanmondi", CallLanguage.BANGLA, "ভাই রান্নাঘরের বেসিনের নিচ দিয়ে পানি পড়তেছে, জরুরি প্লাম্বার লাগবে",
                Trade.PLUMBING, 0.91, false, true, CallStatus.COMPLETED, 1400, "বেসিনের|পানি|প্লাম্বার", 9,
                "W-201,W-202", "W-201", 0.91);
        seedCall("01911-455120", "Mirpur 10", CallLanguage.ENGLISH, "Need someone for two damp bedroom walls, putty and paint",
                Trade.PAINTING, 0.83, true, false, CallStatus.COMPLETED, 1300, "damp|walls|paint", 25,
                "W-401,W-402", "W-401", 0.96);
        seedCall("01675-118904", "Gulshan", CallLanguage.BANGLISH, "bhai deyal er kaj ache, kalke ashte parben?",
                Trade.PAINTING, 0.38, false, false, CallStatus.NEEDS_REVIEW, 1350, "deyal|kaj", 2,
                null, null, 0.81);
        seedCall("01730-224455", "Badda", CallLanguage.BANGLISH, "almari er dorja bhenge geche, kathmistri lagbe kalke",
                Trade.CARPENTRY, 0.88, false, false, CallStatus.SMS_DISPATCHED, 1500, "almari|dorja|kathmistri", 6,
                "W-601,W-604", null, 0.9);
        // One active call mid-pipeline (workers ranked, SMS not sent yet) so "Live" is never empty on startup.
        seedCall("01713-552090", "Mohammadpur", CallLanguage.BANGLISH, "bathroom er tiles bhenge geche, rajmistri lagbe aj bikele",
                Trade.MASONRY, 0.9, false, true, CallStatus.MATCHED, 1500, "tiles|bhenge|rajmistri", 1,
                "W-501,W-502", null, 0.92);
        log.info("Seeded initial hotline calls");
    }

    /**
     * Reset Calls: deletes ALL calls, events, SMS logs and WebRTC room history,
     * restarts their id counters (codes start again at C-4021 / J-1021), restores the seeded
     * workers' availability/history, and seeds the initial calls. Workers added via the API are kept.
     */
    @Transactional
    public Map<String, Object> resetCalls() {
        long removedCalls = calls.count();
        events.deleteAllInBatch();
        smsLogs.deleteAllInBatch();
        rooms.deleteAllInBatch();
        calls.deleteAllInBatch();
        em.flush();
        for (String table : List.of("call_sessions", "call_events", "sms_dispatch_logs")) {
            try {
                // Same syntax on PostgreSQL (identity columns) and H2.
                em.createNativeQuery("ALTER TABLE " + table + " ALTER COLUMN id RESTART WITH 1").executeUpdate();
            } catch (RuntimeException e) {
                log.warn("Could not restart id sequence for {}: {}", table, e.getMessage());
            }
        }
        int restored = 0;
        for (Seed s : WORKERS) {
            Worker w = workers.findByWorkerCode(s.code()).orElse(null);
            if (w == null) continue;
            applySeedState(w, s);
            workers.save(w);
            restored++;
        }
        seedCalls();
        log.info("Calls reset: removed {} calls, restored {} workers, seeded initial calls", removedCalls, restored);
        return Map.of("removedCalls", removedCalls, "restoredWorkers", restored, "seededCalls", calls.count());
    }

    private void seedCall(String phone, String area, CallLanguage lang, String transcript, Trade trade, double conf,
                          boolean implicit, boolean urgent, CallStatus status, int wage, String cues, int minutesAgo,
                          String matchedCodes, String acceptedCode, double asrConf) {
        DhakaAreas.Area a = DhakaAreas.resolve(area);
        Instant created = Instant.now().minus(Duration.ofMinutes(minutesAgo));
        CallSession c = new CallSession();
        c.setCallerPhone(phone);
        c.setArea(a.zone());
        c.setLatitude(a.lat());
        c.setLongitude(a.lon());
        c.setLanguage(lang);
        c.setTranscript(transcript);
        c.setPredictedTrade(trade);
        c.setConfidence(conf);
        c.setImplicitMatch(implicit);
        c.setUrgent(urgent);
        c.setStatus(status);
        c.setOfferedWage(wage);
        c.setCues(cues);
        c.setAsrConfidence(asrConf);
        c.setQty(1);
        c.setGuardrailFlagged(false);
        c.setClassifierSource("seed");
        c.setCreatedAt(created);
        c.setProbabilitiesJson(probabilities(trade, conf));
        long total = workers.count();
        c.setPoolTotal((int) total);
        c.setTradeCount((int) workers.findAll().stream().filter(w -> w.canDo(trade)).count());
        if (matchedCodes != null) {
            c.setMatchedWorkerCodes(matchedCodes);
            c.setRadiusCount(matchedCodes.split(",").length);
            c.setMatchedAt(created.plusSeconds(14));
            if (status == CallStatus.SMS_DISPATCHED || status == CallStatus.COMPLETED) {
                c.setDispatchedAt(created.plusSeconds(17));
                c.setSmsSentCount(matchedCodes.split(",").length);
            }
        }
        if (acceptedCode != null) {
            workers.findByWorkerCode(acceptedCode).ifPresent(w -> c.setAssignedWorkerId(w.getId()));
            c.setCompletedAt(created.plusSeconds(41));
        }
        CallSession saved = calls.save(c);
        saved.setCallCode("C-" + (4020 + saved.getId()));
        saved.setJobCode("J-" + (1020 + saved.getId()));
        calls.save(saved);

        String code = saved.getCallCode();
        event(code, "INBOUND", "backend", "Inbound call accepted · " + lang.label() + " · " + a.zone(), false, created);
        event(code, "CLASSIFIED", "ml", "Trade → " + trade.display() + " (" + Math.round(conf * 100) + "%) via seed", false, created.plusSeconds(9));
        if (status == CallStatus.NEEDS_REVIEW) {
            event(code, "REVIEW", "ml", "Confidence " + Math.round(conf * 100) + "% below 60% · Sent to operator", true, created.plusSeconds(10));
        }
        if (saved.getMatchedAt() != null) {
            event(code, "MATCHED", "ml", "Ranked " + matchedCodes.split(",").length + " " + trade.display() + "(s) within 5.0 km", false, saved.getMatchedAt());
        }
        if (saved.getDispatchedAt() != null) {
            event(code, "SMS", "sms", saved.getSmsSentCount() + " Bangla SMS sent · Reply YES " + saved.getJobCode(), false, saved.getDispatchedAt());
        }
        if (saved.getCompletedAt() != null) {
            String name = workers.findByWorkerCode(acceptedCode).map(Worker::getFullName).orElse(acceptedCode);
            event(code, "YES", "sms", name + " replied YES · Connected", false, saved.getCompletedAt());
        }
    }

    private void event(String code, String type, String source, String msg, boolean warn, Instant at) {
        CallEvent e = new CallEvent();
        e.setCallCode(code);
        e.setType(type);
        e.setSource(source);
        e.setMessage(msg);
        e.setWarn(warn);
        e.setCreatedAt(at);
        events.save(e);
    }

    /** Plausible top-4 distribution for seeded rows (live rows store the real ML output). */
    private static String probabilities(Trade top, double conf) {
        StringBuilder sb = new StringBuilder("[");
        double rest = 1.0 - conf;
        double[] shares = {0.52, 0.3, 0.18};
        int i = 0;
        sb.append(String.format(java.util.Locale.ROOT, "{\"trade\":\"%s\",\"label\":\"%s\",\"score\":%.1f}", top.display(), top.key(), conf * 100));
        for (Trade t : Trade.values()) {
            if (t == top || i >= 3) continue;
            sb.append(String.format(java.util.Locale.ROOT, ",{\"trade\":\"%s\",\"label\":\"%s\",\"score\":%.1f}", t.display(), t.key(), rest * shares[i] * 100));
            i++;
        }
        return sb.append("]").toString();
    }
}
