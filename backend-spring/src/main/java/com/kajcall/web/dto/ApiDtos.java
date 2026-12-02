package com.kajcall.web.dto;

import java.time.Instant;
import java.util.List;
import java.util.Map;

import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;

/**
 * Request/response shapes of the REST API. Field names deliberately match what
 * {@code frontend/src/services/kajcallApi.ts} reads (name, phone, trade, area,
 * dailyWageBdt, distanceKm, etaMin, matchedWorkers, smsSentCount, ...), while also
 * exposing the persistent entity names (fullName, phoneNumber, primaryTrade, ...).
 */
public final class ApiDtos {

    private ApiDtos() {
    }

    // ---------------------------------------------------------------- workers

    public record WorkerDto(
            String id,
            Long dbId,
            String name,
            String fullName,
            String phone,
            String phoneNumber,
            String trade,
            String primaryTrade,
            String secondaryTrade,
            String tradeBn,
            String area,
            String areaLabel,
            String areaBn,
            int dailyWageBdt,
            int dailyWage,
            double latitude,
            double longitude,
            double rating,
            double reliabilityScore,
            int completedJobs,
            double distanceKm,
            int etaMin,
            boolean available,
            String status,
            boolean verified,
            List<String> skills,
            List<String> skillTags,
            double x,
            double y,
            Double matchScore,
            Double mlScore) {
    }

    public record CreateWorkerRequest(
            @NotBlank String fullName,
            @NotBlank String phoneNumber,
            @NotBlank String primaryTrade,
            String secondaryTrade,
            @NotNull @Min(200) @Max(20000) Integer dailyWage,
            Double latitude,
            Double longitude,
            @NotBlank String areaLabel,
            List<String> skills) {
    }

    public record AvailabilityRequest(@NotNull Boolean available) {
    }

    // ---------------------------------------------------------------- matching

    /** Mirrors the frontend's JobDispatchRequest (plus optional coordinates). */
    public record DispatchRequest(
            String callerPhone,
            String area,
            String trade,
            String transcript,
            String urgency,
            Integer maxDailyWageBdt,
            Integer qty,
            String strategy,
            List<String> workerIds,
            Double latitude,
            Double longitude,
            Boolean sendSms) {
    }

    public record DispatchResponse(
            String jobId,
            String callId,
            String status,
            String trade,
            String area,
            String strategy,
            String rankingSource,
            String classifierSource,
            boolean guardrailFlagged,
            Double fraudProbability,
            List<String> requiredSkills,
            List<String> relaxations,
            List<WorkerDto> matchedWorkers,
            int smsSentCount,
            String smsPreview,
            String message,
            Instant timestamp) {
    }

    // ---------------------------------------------------------------- calls

    public record CallDto(
            Long dbId,
            String id,
            String jobId,
            String area,
            String phone,
            String lang,
            String transcript,
            String trade,
            String tradeKey,
            String tradeBn,
            double confidence,
            boolean lowConfidence,
            boolean implicitMatch,
            boolean guardrailFlagged,
            boolean urgent,
            Integer offeredWage,
            List<String> cues,
            String classifierSource,
            String status,
            String assignedWorkerId,
            double latitude,
            double longitude,
            Instant createdAt,
            List<Map<String, Object>> probabilities,
            int asrAccuracy,
            int qty,
            String when,
            int acceptedCount,
            int smsSentCount,
            int repeatCount,
            String poolFunnel,
            List<WorkerCandidateDto> workers,
            Instant matchedAt,
            Instant dispatchedAt,
            Instant completedAt) {
    }

    /**
     * Ranked worker for a call: real latitude/longitude (map markers) plus x/y % positions
     * relative to the client pin (legacy radar projection).
     */
    public record WorkerCandidateDto(String id, String name, double latitude, double longitude, double x, double y,
                                     double distanceKm, int etaMin, String rating, String phone, int dailyWageBdt,
                                     boolean accepted) {
    }

    public record EventDto(Long id, String callId, String type, String source, String msg, boolean warn,
                           Instant createdAt) {
    }

    public record StatsDto(long activeCalls, long completedToday, long matchedToday, long needsReview,
                           long workersAvailable, long workersTotal, long smsToday, Long avgSecondsToYes,
                           Instant serverTime) {
    }

    public record SimulateCallRequest(
            String transcript,
            String area,
            String callerPhone,
            String language,
            Integer maxDailyWageBdt,
            Boolean urgent,
            Boolean autoDispatch,
            String strategy,
            Double asrConfidence) {
    }

    public record SimulateCallResponse(CallDto call, DispatchResponse dispatch,
                                       List<Map<String, Object>> probabilities) {
    }

    /**
     * Operator gate. action: ASSIGN (set trade + rematch), REPEAT (caller asked to repeat; with a
     * transcript the same call is re-classified and rematched), DISPATCH (send to workerId).
     */
    public record OverrideRequest(String action, String trade, String workerId, String status, String note,
                                  String transcript, Double asrConfidence) {
    }

    // ---------------------------------------------------------------- sms

    public record SmsDispatchRequest(String jobCode, @NotBlank String recipientPhone, String recipientRole,
                                     @NotBlank String messageBn) {
    }

    public record SmsLogDto(Long id, String jobCode, String recipientPhone, String recipientRole,
                            String messageBn, String deliveryStatus, Instant sentAt) {
    }

    public record SmsReplyRequest(@NotBlank String from, @NotBlank String body) {
    }

    public record SmsReplyResponse(boolean accepted, String jobCode, String reason, WorkerDto worker,
                                   String clientSms, List<SmsLogDto> sent) {
    }

    // ---------------------------------------------------------------- webrtc

    public record CreateRoomRequest(String roomId, String jobCode, String callerPhone, String workerId) {
    }

    public record SdpPayload(@NotBlank String sdp, String type, String role) {
    }

    public record IceCandidatePayload(@NotBlank String role, String candidate, String sdpMid, Integer sdpMLineIndex,
                                      String usernameFragment) {
    }

    public record RoomDto(String roomId, String status, String jobCode, String callerPhone, Long workerId,
                          Instant createdAt, Instant connectedAt, Instant endedAt) {
    }

    public record RoomStateDto(String roomId, String status, Map<String, String> offer, Map<String, String> answer,
                               List<Map<String, Object>> candidates, int nextCandidateOffset, boolean ended,
                               Instant createdAt) {
    }
}
