package com.kajcall.service;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

import com.fasterxml.jackson.core.type.TypeReference;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.kajcall.config.KajCallProperties;
import com.kajcall.domain.CallSession;
import com.kajcall.domain.Enums.CallLanguage;
import com.kajcall.domain.Enums.CallStatus;
import com.kajcall.domain.Enums.RecipientRole;
import com.kajcall.domain.Trade;
import com.kajcall.domain.Worker;
import com.kajcall.matching.DhakaAreas;
import com.kajcall.matching.GeoUtils;
import com.kajcall.matching.MatchContext;
import com.kajcall.matching.ScoredCandidate;
import com.kajcall.ml.KeywordTradeClassifier;
import com.kajcall.ml.MlInferencePort;
import com.kajcall.ml.MlInferencePort.TradePrediction;
import com.kajcall.repository.CallSessionRepository;
import com.kajcall.repository.SmsDispatchLogRepository;
import com.kajcall.repository.WorkerRepository;
import com.kajcall.service.MatchingService.MatchOutcome;
import com.kajcall.web.dto.ApiDtos.CallDto;
import com.kajcall.web.dto.ApiDtos.DispatchRequest;
import com.kajcall.web.dto.ApiDtos.DispatchResponse;
import com.kajcall.web.dto.ApiDtos.OverrideRequest;
import com.kajcall.web.dto.ApiDtos.SimulateCallRequest;
import com.kajcall.web.dto.ApiDtos.SimulateCallResponse;
import com.kajcall.web.dto.ApiDtos.StatsDto;
import com.kajcall.web.dto.ApiDtos.WorkerCandidateDto;
import com.kajcall.web.dto.ApiDtos.WorkerDto;
import com.kajcall.web.dto.DtoMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * Hotline use cases: classify a caller's request, open a job, match workers,
 * alert them by SMS, and let operators review / override.
 *
 * <p>Status lifecycle: LIVE → MATCHED → SMS_DISPATCHED → COMPLETED, with
 * NEEDS_REVIEW whenever ML confidence is low or the fraud guardrail fires.
 * Every transition is written to the event log ({@link EventService}).
 */
@Service
public class CallService {

    private static final double LOW_CONFIDENCE = 0.6;
    private static final ZoneId DHAKA = ZoneId.of("Asia/Dhaka");

    private final CallSessionRepository calls;
    private final WorkerRepository workers;
    private final SmsDispatchLogRepository smsLogs;
    private final MatchingService matching;
    private final SmsService sms;
    private final MlInferencePort ml;
    private final KeywordTradeClassifier fallbackClassifier;
    private final EventService events;
    private final ObjectMapper json;
    private final KajCallProperties props;

    public CallService(CallSessionRepository calls, WorkerRepository workers, SmsDispatchLogRepository smsLogs,
                       MatchingService matching, SmsService sms, MlInferencePort ml,
                       KeywordTradeClassifier fallbackClassifier, EventService events, ObjectMapper json,
                       KajCallProperties props) {
        this.calls = calls;
        this.workers = workers;
        this.smsLogs = smsLogs;
        this.matching = matching;
        this.sms = sms;
        this.ml = ml;
        this.fallbackClassifier = fallbackClassifier;
        this.events = events;
        this.json = json;
        this.props = props;
    }

    public TradePrediction classify(String transcript, Integer wage, Double lat, Double lon) {
        return ml.classifyTrade(transcript, wage, lat, lon).orElseGet(() -> fallbackClassifier.classify(transcript));
    }

    // ---------------------------------------------------------------- queries

    @Transactional(readOnly = true)
    public List<CallDto> recent() {
        return calls.findTop50ByOrderByCreatedAtDesc().stream().map(this::toDto).toList();
    }

    @Transactional(readOnly = true)
    public CallDto get(String idOrCode) {
        return toDto(find(idOrCode));
    }

    private CallSession find(String idOrCode) {
        return calls.findByCallCode(idOrCode)
                .or(() -> calls.findByJobCode(idOrCode))
                .or(() -> {
                    try {
                        return calls.findById(Long.parseLong(idOrCode));
                    } catch (NumberFormatException e) {
                        return Optional.empty();
                    }
                })
                .orElseThrow(() -> new NotFoundException("Call " + idOrCode + " not found"));
    }

    private CallDto toDto(CallSession c) {
        Worker assigned = c.getAssignedWorkerId() == null ? null : workers.findById(c.getAssignedWorkerId()).orElse(null);
        List<WorkerCandidateDto> cands = new ArrayList<>();
        double lat = c.getLatitude() == null ? 23.79 : c.getLatitude();
        double lon = c.getLongitude() == null ? 90.40 : c.getLongitude();
        for (String code : csv(c.getMatchedWorkerCodes())) {
            workers.findByWorkerCode(code).ifPresent(w -> {
                double d = GeoUtils.round1(Math.max(0.1, GeoUtils.haversineKm(lat, lon, w.getLatitude(), w.getLongitude())));
                double[] xy = DhakaAreas.radar(lat, lon, w.getLatitude(), w.getLongitude());
                boolean accepted = c.getStatus() == CallStatus.COMPLETED && assigned != null && assigned.getId().equals(w.getId());
                cands.add(new WorkerCandidateDto(w.getWorkerCode(), w.getFullName(), w.getLatitude(), w.getLongitude(), xy[0], xy[1], d,
                        GeoUtils.etaMinutes(d), String.format(Locale.ROOT, "%.1f", w.getRating() == null ? 4.5 : w.getRating()),
                        w.getPhoneNumber(), w.getDailyWage(), accepted));
            });
        }
        return DtoMapper.call(c, assigned == null ? null : assigned.getWorkerCode(), cands, parseProbabilities(c));
    }

    private List<Map<String, Object>> parseProbabilities(CallSession c) {
        if (c.getProbabilitiesJson() == null || c.getProbabilitiesJson().isBlank()) return List.of();
        try {
            return json.readValue(c.getProbabilitiesJson(), new TypeReference<List<Map<String, Object>>>() {
            });
        } catch (Exception e) {
            return List.of();
        }
    }

    private String writeProbabilities(TradePrediction pred) {
        try {
            return json.writeValueAsString(pred.probabilities());
        } catch (Exception e) {
            return "[]";
        }
    }

    private static List<String> csv(String s) {
        if (s == null || s.isBlank()) return List.of();
        return Arrays.stream(s.split(",")).map(String::trim).filter(x -> !x.isEmpty()).toList();
    }

    @Transactional(readOnly = true)
    public StatsDto stats() {
        Instant startOfDay = LocalDate.now(DHAKA).atStartOfDay(DHAKA).toInstant();
        List<CallSession> all = calls.findAll();
        long active = all.stream().filter(c -> c.getStatus() != CallStatus.COMPLETED).count();
        long review = all.stream().filter(c -> c.getStatus() == CallStatus.NEEDS_REVIEW).count();
        long completedToday = all.stream().filter(c -> c.getStatus() == CallStatus.COMPLETED
                && (c.getCompletedAt() != null ? c.getCompletedAt() : c.getCreatedAt()).isAfter(startOfDay)).count();
        long matchedToday = all.stream().filter(c -> c.getMatchedAt() != null && c.getMatchedAt().isAfter(startOfDay)).count();
        Long avgYes = null;
        List<Long> secs = all.stream().filter(c -> c.getCompletedAt() != null && c.getCreatedAt() != null)
                .map(c -> Duration.between(c.getCreatedAt(), c.getCompletedAt()).toSeconds())
                .filter(s -> s >= 0).toList();
        if (!secs.isEmpty()) avgYes = Math.round(secs.stream().mapToLong(Long::longValue).average().orElse(0));
        long smsToday = smsLogs.findAll().stream().filter(l -> l.getSentAt() != null && l.getSentAt().isAfter(startOfDay)).count();
        List<Worker> ws = workers.findAll();
        long avail = ws.stream().filter(w -> Boolean.TRUE.equals(w.getAvailable())).count();
        return new StatsDto(active, completedToday, matchedToday, review, avail, ws.size(), smsToday, avgYes, Instant.now());
    }

    // ---------------------------------------------------------------- commands

    /** Creates the CallSession row, assigns C-xxxx / J-xxxx codes and logs the ASR/ML events. */
    @Transactional
    public CallSession open(String callerPhone, String area, String transcript, CallLanguage lang,
                            TradePrediction pred, Integer wage, boolean urgent, Double lat, Double lon,
                            Double asrConfidence, int qty) {
        DhakaAreas.Area a = DhakaAreas.resolve(area);
        CallSession c = new CallSession();
        c.setCallerPhone(callerPhone);
        c.setArea(a.zone());
        c.setLatitude(lat != null ? lat : a.lat());
        c.setLongitude(lon != null ? lon : a.lon());
        c.setLanguage(lang);
        c.setOfferedWage(wage);
        c.setUrgent(urgent);
        c.setQty(Math.max(1, qty));
        c.setAsrConfidence(asrConfidence);
        applyPrediction(c, transcript, pred);
        CallSession saved = calls.save(c);
        saved.setCallCode("C-" + (4020 + saved.getId()));
        saved.setJobCode("J-" + (1020 + saved.getId()));
        calls.save(saved);
        events.record(saved.getCallCode(), "INBOUND", "backend",
                "Inbound call accepted · " + lang.label() + " · " + a.zone(), false);
        logAsr(saved);
        logClassification(saved, pred, "");
        return saved;
    }

    private void applyPrediction(CallSession c, String transcript, TradePrediction pred) {
        c.setTranscript(transcript);
        c.setPredictedTrade(Trade.from(pred.label()));
        c.setConfidence(pred.confidence());
        c.setImplicitMatch(pred.implicitMatch());
        c.setGuardrailFlagged(pred.guardrailFlagged());
        c.setCues(String.join("|", pred.cues()));
        c.setClassifierSource(pred.source());
        c.setProbabilitiesJson(writeProbabilities(pred));
        c.setStatus(pred.guardrailFlagged() || pred.confidence() < LOW_CONFIDENCE ? CallStatus.NEEDS_REVIEW : CallStatus.LIVE);
    }

    /** Voice-originated calls (asrConfidence set) get an explicit speech-to-text event. */
    private void logAsr(CallSession c) {
        if (c.getAsrConfidence() == null) return;
        String words = c.getTranscript() == null ? "" : c.getTranscript();
        if (words.length() > 70) words = words.substring(0, 67) + "…";
        events.record(c.getCallCode(), "ASR", "ml", "Speech → text · Whisper (" + Math.round(c.getAsrConfidence() * 100)
                + "%) · " + c.getLanguage().label() + " · “" + words + "”", false);
    }

    private void logClassification(CallSession c, TradePrediction pred, String prefix) {
        String src = pred.source().startsWith("ml") ? "ml" : "backend";
        events.record(c.getCallCode(), "CLASSIFIED", src, prefix + "Trade → " + c.getPredictedTrade().display()
                + " (" + Math.round(pred.confidence() * 100) + "%) via " + pred.source()
                + (pred.implicitMatch() ? " · implicit_match" : ""), false);
        if (pred.guardrailFlagged()) {
            events.record(c.getCallCode(), "REVIEW", "ml", "Fraud guardrail flagged job · Sent to operator", true);
        } else if (pred.confidence() < LOW_CONFIDENCE) {
            events.record(c.getCallCode(), "REVIEW", src, "Confidence " + Math.round(pred.confidence() * 100)
                    + "% below " + Math.round(LOW_CONFIDENCE * 100) + "% · Sent to operator", true);
        }
    }

    /** POST /api/match and /api/matching/dispatch. */
    @Transactional
    public DispatchResponse dispatch(DispatchRequest req) {
        String transcript = req.transcript() == null ? "" : req.transcript();
        DhakaAreas.Area area = DhakaAreas.resolve(req.area());
        double lat = req.latitude() != null ? req.latitude() : area.lat();
        double lon = req.longitude() != null ? req.longitude() : area.lon();
        int wage = req.maxDailyWageBdt() == null ? 1500 : req.maxDailyWageBdt();

        TradePrediction pred;
        if (req.trade() != null && !req.trade().isBlank()) {
            Trade t = Trade.from(req.trade());
            TradePrediction mlPred = transcript.isBlank() ? null : classify(transcript, wage, lat, lon);
            pred = new TradePrediction(t.key(), t.display(), mlPred == null ? 1.0 : Math.max(mlPred.confidence(), 0.9),
                    mlPred != null && mlPred.implicitMatch(), mlPred != null && mlPred.guardrailFlagged(),
                    mlPred == null ? List.of() : mlPred.cues(), mlPred == null ? List.of() : mlPred.probabilities(),
                    mlPred == null ? Map.of() : mlPred.allProbabilities(), "operator+" + (mlPred == null ? "none" : mlPred.source()));
        } else {
            pred = classify(transcript, wage, lat, lon);
        }
        boolean urgent = req.urgency() == null || "ASAP".equalsIgnoreCase(req.urgency());
        int qty = req.qty() == null ? 1 : req.qty();
        CallSession call = open(req.callerPhone(), req.area(), transcript, CallLanguage.from(detectLanguage(transcript)),
                pred, wage, urgent, lat, lon, null, qty);
        return runMatching(call, req.strategy(), qty, req.urgency(), req.workerIds(),
                req.sendSms() == null || req.sendSms(), false);
    }

    /**
     * Rank workers and alert them. Sets MATCHED, then SMS_DISPATCHED once SMS go out.
     *
     * @param operatorApproved an operator already cleared this call, so the guardrail must not re-hold it
     */
    private DispatchResponse runMatching(CallSession call, String strategy, int qty, String urgency,
                                         List<String> preferred, boolean sendSms, boolean operatorApproved) {
        Trade trade = call.getPredictedTrade();
        MatchContext ctx = new MatchContext(trade, call.getArea(), call.getLatitude(), call.getLongitude(),
                call.getOfferedWage() == null ? 1500 : call.getOfferedWage(), qty, call.getTranscript(), urgency,
                preferred, props.matching().radiusKm());
        MatchOutcome outcome = matching.match(ctx, strategy, props.matching().expandedRadiusKm());

        boolean flagged = !operatorApproved && (Boolean.TRUE.equals(call.getGuardrailFlagged()) || outcome.guardrailFlagged());
        if (flagged && call.getStatus() != CallStatus.NEEDS_REVIEW) {
            call.setGuardrailFlagged(true);
            call.setStatus(CallStatus.NEEDS_REVIEW);
            events.record(call.getCallCode(), "REVIEW", "ml", "Fraud guardrail flagged job · Sent to operator", true);
        }

        List<WorkerDto> matched = new ArrayList<>();
        List<String> codes = new ArrayList<>();
        int sent = 0;
        String preview = null;
        for (ScoredCandidate sc : outcome.ranked()) {
            Worker w = sc.worker();
            codes.add(w.getWorkerCode());
            matched.add(DtoMapper.worker(w, call.getLatitude(), call.getLongitude(), sc.finalScore(), sc.mlScore()));
            // Workers are offered their own registered daily rate (already ≤ caller's ceiling).
            String msg = sms.workerJobSms(call.getJobCode(), trade, call.getArea(), sc.distanceKm(), w.getDailyWage(), urgency);
            if (preview == null) preview = msg;
            // Guardrail: never blast SMS for a flagged (likely scam) job — operator must review first.
            if (sendSms && !flagged) {
                sms.send(call.getJobCode(), w.getPhoneNumber(), RecipientRole.WORKER, msg);
                sent++;
            }
        }

        call.setPoolTotal(outcome.poolTotal());
        call.setTradeCount(outcome.tradeCount());
        call.setRadiusCount(outcome.radiusCount());
        if (!codes.isEmpty()) {
            call.setMatchedWorkerCodes(String.join(",", codes));
            if (!flagged) {
                call.setMatchedAt(Instant.now());
                call.setStatus(CallStatus.MATCHED);
                String rel = outcome.relaxations().isEmpty() ? "" : " · " + String.join(", ", outcome.relaxations());
                events.record(call.getCallCode(), "MATCHED", outcome.rankingSource().startsWith("ml") ? "ml" : "backend",
                        "Ranked " + codes.size() + " " + trade.display() + "(s) within "
                                + outcome.effectiveContext().radiusKm() + " km · " + outcome.rankingSource() + rel, false);
            }
        } else {
            events.record(call.getCallCode(), "NO_MATCH", "backend", "No " + trade.display() + " available within "
                    + outcome.effectiveContext().radiusKm() + " km · queued for operator", true);
        }
        if (sent > 0) {
            call.setStatus(CallStatus.SMS_DISPATCHED);
            call.setDispatchedAt(Instant.now());
            call.setSmsSentCount((call.getSmsSentCount() == null ? 0 : call.getSmsSentCount()) + sent);
            events.record(call.getCallCode(), "SMS", "sms", sent + " Bangla SMS sent · Reply YES " + call.getJobCode(), false);
        } else if (flagged && !codes.isEmpty()) {
            events.record(call.getCallCode(), "SMS_HELD", "backend", "Worker SMS held pending operator review", true);
        }
        calls.save(call);

        String status = matched.isEmpty() ? "QUEUED" : flagged ? "HELD_FOR_REVIEW" : "DISPATCHED";
        String message = matched.isEmpty()
                ? "No " + trade.display() + " available within " + outcome.effectiveContext().radiusKm() + " km — queued for operator"
                : flagged ? "Guardrail flagged this job — SMS held for operator review"
                : "Live dispatch via Spring Boot :8080 · " + sent + " worker SMS sent (" + outcome.rankingSource() + ")";
        return new DispatchResponse(call.getJobCode(), call.getCallCode(), status, trade.display(), call.getArea(),
                strategy == null ? "balanced" : strategy, outcome.rankingSource(), call.getClassifierSource(), flagged,
                outcome.fraudProbability(), outcome.requiredSkills(), outcome.relaxations(), matched, sent,
                preview == null ? "" : preview, message, Instant.now());
    }

    /** POST /api/calls/simulate — a hotline call through the full pipeline (ASR text → ML → match → SMS). */
    @Transactional
    public SimulateCallResponse simulate(SimulateCallRequest req) {
        // Never invent a request: an empty transcript (e.g. failed ASR) is a client error, not a default call.
        if (req.transcript() == null || req.transcript().isBlank()) {
            throw new IllegalArgumentException("transcript is required (send the ASR text from /api/asr/transcribe)");
        }
        String transcript = req.transcript().trim();
        DhakaAreas.Area area = DhakaAreas.resolve(req.area());
        int wage = req.maxDailyWageBdt() == null ? 1600 : req.maxDailyWageBdt();
        TradePrediction pred = classify(transcript, wage, area.lat(), area.lon());
        CallLanguage lang = req.language() == null || req.language().isBlank() || "auto".equalsIgnoreCase(req.language())
                ? CallLanguage.from(detectLanguage(transcript)) : CallLanguage.from(req.language());
        boolean urgent = req.urgent() == null || req.urgent();
        CallSession call = open(req.callerPhone() == null ? "01712-900412" : req.callerPhone(), area.label(), transcript,
                lang, pred, wage, urgent, area.lat(), area.lon(), req.asrConfidence(), 1);
        DispatchResponse dispatch = null;
        // Low-confidence / flagged calls wait for the operator gate before any matching or SMS.
        if ((req.autoDispatch() == null || req.autoDispatch()) && call.getStatus() != CallStatus.NEEDS_REVIEW) {
            dispatch = runMatching(call, req.strategy(), 1, urgent ? "ASAP" : "Today", null, true, false);
        }
        return new SimulateCallResponse(toDto(call), dispatch, pred.probabilities());
    }

    /** POST /api/calls/{id}/override — operator gate: ASSIGN, REPEAT or DISPATCH. */
    @Transactional
    public SimulateCallResponse override(String idOrCode, OverrideRequest req) {
        CallSession call = find(idOrCode);
        String action = req.action() == null || req.action().isBlank()
                ? (req.workerId() != null && !req.workerId().isBlank() ? "DISPATCH"
                : req.transcript() != null && !req.transcript().isBlank() ? "REPEAT"
                : req.trade() != null && !req.trade().isBlank() ? "ASSIGN" : "STATUS")
                : req.action().trim().toUpperCase(Locale.ROOT);
        String urgency = Boolean.TRUE.equals(call.getUrgent()) ? "ASAP" : "Today";
        DispatchResponse dispatch = null;
        List<Map<String, Object>> probs = List.of();

        // Strict lifecycle: a completed job is final, and COMPLETED only ever comes from a worker's
        // YES (POST /api/sms/reply) — never from an operator shortcut.
        if (call.getStatus() == CallStatus.COMPLETED) {
            throw new IllegalStateException(call.getCallCode() + " is already COMPLETED (worker said YES)");
        }
        if (req.status() != null && "COMPLETED".equalsIgnoreCase(req.status().trim())) {
            throw new IllegalArgumentException("COMPLETED requires a worker YES via POST /api/sms/reply");
        }

        switch (action) {
            case "ASSIGN" -> {
                Trade t = req.trade() == null || req.trade().isBlank() ? call.getPredictedTrade() : Trade.from(req.trade());
                call.setPredictedTrade(t);
                call.setClassifierSource("operator-override");
                call.setConfidence(1.0);
                call.setGuardrailFlagged(false);
                call.setStatus(CallStatus.LIVE);
                events.record(call.getCallCode(), "OVERRIDE", "operator", "Operator assigned " + t.display() + " · Resumed match", false);
                dispatch = runMatching(call, "balanced", call.getQty() == null ? 1 : call.getQty(), urgency, null, true, true);
            }
            case "REPEAT" -> {
                if (req.transcript() == null || req.transcript().isBlank()) {
                    // Counted once per IVR prompt; the follow-up transcript does not add another.
                    call.setRepeatCount((call.getRepeatCount() == null ? 0 : call.getRepeatCount()) + 1);
                    events.record(call.getCallCode(), "REPEAT", "operator",
                            "IVR prompted caller to repeat · Awaiting new audio", true);
                } else {
                    TradePrediction pred = classify(req.transcript(), call.getOfferedWage(), call.getLatitude(), call.getLongitude());
                    applyPrediction(call, req.transcript(), pred);
                    call.setAsrConfidence(req.asrConfidence());
                    call.setLanguage(CallLanguage.from(detectLanguage(req.transcript())));
                    probs = pred.probabilities();
                    logAsr(call);
                    logClassification(call, pred, "Re-transcribed · ");
                    if (call.getStatus() != CallStatus.NEEDS_REVIEW) {
                        dispatch = runMatching(call, "balanced", call.getQty() == null ? 1 : call.getQty(), urgency, null, true, false);
                    }
                }
            }
            case "DISPATCH" -> {
                Worker w = workers.findByWorkerCode(req.workerId())
                        .orElseThrow(() -> new NotFoundException("Worker " + req.workerId() + " not found"));
                events.record(call.getCallCode(), "OVERRIDE", "operator", "Operator dispatched " + w.getFullName(), false);
                dispatch = runMatching(call, "balanced", 1, urgency, List.of(w.getWorkerCode()), true, true);
            }
            case "STATUS" -> {
                // status-only change handled below
            }
            default -> throw new IllegalArgumentException("Unknown override action: " + action);
        }
        if (req.status() != null && !req.status().isBlank()) {
            call.setStatus(CallStatus.valueOf(req.status().trim().toUpperCase(Locale.ROOT)));
            events.record(call.getCallCode(), "OVERRIDE", "operator", "Operator set status " + call.getStatus(), false);
        }
        calls.save(call);
        return new SimulateCallResponse(toDto(call), dispatch, probs);
    }

    static String detectLanguage(String text) {
        if (text == null || text.isBlank()) return "Banglish";
        long bn = text.codePoints().filter(cp -> cp >= 0x0980 && cp <= 0x09FF).count();
        long latin = text.codePoints().filter(cp -> (cp >= 'a' && cp <= 'z') || (cp >= 'A' && cp <= 'Z')).count();
        if (bn > 0 && bn >= latin) return "Bangla";
        List<String> words = Arrays.asList(text.toLowerCase(Locale.ROOT).split("[^a-z]+"));
        for (String m : new String[]{"bhai", "vai", "apa", "lagbe", "kortese", "korte", "hoye", "hobe", "geche", "gese",
                "pathan", "basa", "basar", "amar", "amader", "joruri", "jorury", "pani", "kaj", "er", "ache", "nai", "nei",
                "kalke", "thik", "bhenge", "noshto", "kharap", "dibo", "ekta", "ekjon", "mistri", "porche", "deyal", "rong"}) {
            if (words.contains(m)) return "Banglish";
        }
        return bn == 0 ? "English" : "Banglish";
    }
}
