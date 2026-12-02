package com.kajcall.web.dto;

import java.util.Arrays;
import java.util.List;
import java.util.Locale;

import com.kajcall.domain.CallSession;
import com.kajcall.domain.SmsDispatchLog;
import com.kajcall.domain.VoiceCallRoom;
import com.kajcall.domain.Worker;
import com.kajcall.matching.DhakaAreas;
import com.kajcall.matching.GeoUtils;
import com.kajcall.web.dto.ApiDtos.CallDto;
import com.kajcall.web.dto.ApiDtos.RoomDto;
import com.kajcall.web.dto.ApiDtos.SmsLogDto;
import com.kajcall.web.dto.ApiDtos.WorkerDto;

/** Entity → DTO mapping in one place (keeps controllers and entities clean). */
public final class DtoMapper {

    private DtoMapper() {
    }

    /** Distance is measured to (refLat, refLon) when given, otherwise to the worker's area hub. */
    public static WorkerDto worker(Worker w, Double refLat, Double refLon, Double matchScore, Double mlScore) {
        DhakaAreas.Area area = DhakaAreas.resolve(w.getAreaLabel());
        double rl = refLat != null ? refLat : area.lat();
        double rn = refLon != null ? refLon : area.lon();
        double dist = GeoUtils.round1(Math.max(0.1, GeoUtils.haversineKm(rl, rn, w.getLatitude(), w.getLongitude())));
        List<String> tags = w.skillList();
        return new WorkerDto(
                w.getWorkerCode(),
                w.getId(),
                w.getFullName(),
                w.getFullName(),
                w.getPhoneNumber(),
                w.getPhoneNumber(),
                w.getPrimaryTrade().display(),
                w.getPrimaryTrade().key(),
                w.getSecondaryTrade() == null ? null : w.getSecondaryTrade().key(),
                w.getPrimaryTrade().bangla(),
                area.zone(),
                w.getAreaLabel(),
                area.bangla(),
                w.getDailyWage(),
                w.getDailyWage(),
                w.getLatitude(),
                w.getLongitude(),
                w.getRating() == null ? 4.5 : w.getRating(),
                w.getReliabilityScore() == null ? 0.65 : Math.round(w.getReliabilityScore() * 1000) / 1000.0,
                w.getCompletedJobs() == null ? 0 : w.getCompletedJobs(),
                dist,
                GeoUtils.etaMinutes(dist),
                Boolean.TRUE.equals(w.getAvailable()),
                w.getStatus().name(),
                Boolean.TRUE.equals(w.getVerified()),
                tags.stream().map(DtoMapper::humanize).toList(),
                tags,
                DhakaAreas.mapX(w.getLongitude()),
                DhakaAreas.mapY(w.getLatitude()),
                matchScore == null ? null : Math.round(matchScore * 1000) / 1000.0,
                mlScore == null ? null : Math.round(mlScore * 1000) / 1000.0);
    }

    public static WorkerDto worker(Worker w) {
        return worker(w, null, null, null, null);
    }

    public static CallDto call(CallSession c, String assignedWorkerCode) {
        return call(c, assignedWorkerCode, List.of(), List.of());
    }

    public static CallDto call(CallSession c, String assignedWorkerCode,
                               List<com.kajcall.web.dto.ApiDtos.WorkerCandidateDto> workers,
                               List<java.util.Map<String, Object>> probabilities) {
        double conf = c.getConfidence() == null ? 0 : c.getConfidence();
        int accepted = (int) workers.stream().filter(com.kajcall.web.dto.ApiDtos.WorkerCandidateDto::accepted).count();
        String funnel = c.getPoolTotal() == null ? "—"
                : c.getPoolTotal() + " → " + c.getTradeCount() + " → " + workers.size();
        return new CallDto(
                c.getId(),
                c.getCallCode(),
                c.getJobCode(),
                c.getArea(),
                c.getCallerPhone(),
                c.getLanguage() == null ? "Banglish" : c.getLanguage().label(),
                c.getTranscript(),
                c.getPredictedTrade() == null ? null : c.getPredictedTrade().display(),
                c.getPredictedTrade() == null ? null : c.getPredictedTrade().key(),
                c.getPredictedTrade() == null ? null : c.getPredictedTrade().bangla(),
                Math.round(conf * 1000) / 10.0,
                conf < 0.6,
                Boolean.TRUE.equals(c.getImplicitMatch()),
                Boolean.TRUE.equals(c.getGuardrailFlagged()),
                Boolean.TRUE.equals(c.getUrgent()),
                c.getOfferedWage(),
                c.getCues() == null || c.getCues().isBlank() ? List.of() : Arrays.asList(c.getCues().split("\\|")),
                c.getClassifierSource(),
                c.getStatus().name(),
                assignedWorkerCode,
                c.getLatitude() == null ? 0 : c.getLatitude(),
                c.getLongitude() == null ? 0 : c.getLongitude(),
                c.getCreatedAt(),
                probabilities,
                c.getAsrConfidence() == null ? 100 : (int) Math.round(c.getAsrConfidence() * 100),
                c.getQty() == null ? 1 : c.getQty(),
                Boolean.TRUE.equals(c.getUrgent()) ? "ASAP" : "Today",
                accepted,
                c.getSmsSentCount() == null ? 0 : c.getSmsSentCount(),
                c.getRepeatCount() == null ? 0 : c.getRepeatCount(),
                funnel,
                workers,
                c.getMatchedAt(),
                c.getDispatchedAt(),
                c.getCompletedAt());
    }

    public static SmsLogDto sms(SmsDispatchLog s) {
        return new SmsLogDto(s.getId(), s.getJobCode(), s.getRecipientPhone(), s.getRecipientRole().name(),
                s.getMessageBn(), s.getDeliveryStatus(), s.getSentAt());
    }

    public static RoomDto room(VoiceCallRoom r) {
        return new RoomDto(r.getRoomId(), r.getStatus().name(), r.getJobCode(), r.getCallerPhone(), r.getWorkerId(),
                r.getCreatedAt(), r.getConnectedAt(), r.getEndedAt());
    }

    /** wiring_db_board → "Wiring DB Board" for chips in the UI. */
    public static String humanize(String tag) {
        return Arrays.stream(tag.split("_"))
                .map(p -> p.length() <= 2 ? p.toUpperCase(Locale.ROOT)
                        : Character.toUpperCase(p.charAt(0)) + p.substring(1))
                .reduce((a, b) -> a + " " + b)
                .orElse(tag);
    }
}
