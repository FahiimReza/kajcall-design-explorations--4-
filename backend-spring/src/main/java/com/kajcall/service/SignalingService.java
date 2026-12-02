package com.kajcall.service;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.concurrent.ConcurrentHashMap;

import com.kajcall.domain.Enums.RoomStatus;
import com.kajcall.domain.VoiceCallRoom;
import com.kajcall.repository.VoiceCallRoomRepository;
import com.kajcall.web.dto.ApiDtos.CreateRoomRequest;
import com.kajcall.web.dto.ApiDtos.IceCandidatePayload;
import com.kajcall.web.dto.ApiDtos.RoomDto;
import com.kajcall.web.dto.ApiDtos.RoomStateDto;
import com.kajcall.web.dto.ApiDtos.SdpPayload;
import com.kajcall.web.dto.DtoMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/**
 * HTTP-polling WebRTC signaling (no WebSocket, no paid telephony).
 *
 * <p>Ephemeral SDP/ICE state lives in memory; the call lifecycle
 * (RINGING → OFFERED → CONNECTED → ENDED) is persisted in {@link VoiceCallRoom}.
 * Roles: "caller" creates the offer, "callee" answers. Each side polls
 * {@code GET /rooms/{id}?role=me&candidateOffset=n} for the *other* side's ICE.
 */
@Service
public class SignalingService {

    private static final String ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
    private static final SecureRandom RANDOM = new SecureRandom();

    /** In-memory signaling state for one room. */
    static final class RoomSignal {
        volatile Map<String, String> offer;
        volatile Map<String, String> answer;
        final List<Map<String, Object>> callerCandidates = new ArrayList<>();
        final List<Map<String, Object>> calleeCandidates = new ArrayList<>();
        volatile RoomStatus status = RoomStatus.RINGING;
        final Instant createdAt = Instant.now();
        volatile Instant endedAt;
    }

    private final Map<String, RoomSignal> rooms = new ConcurrentHashMap<>();
    private final VoiceCallRoomRepository repo;

    public SignalingService(VoiceCallRoomRepository repo) {
        this.repo = repo;
    }

    private static String newRoomId() {
        StringBuilder sb = new StringBuilder("KC-");
        for (int i = 0; i < 5; i++) sb.append(ALPHABET.charAt(RANDOM.nextInt(ALPHABET.length())));
        return sb.toString();
    }

    private static String normalise(String roomId) {
        return roomId == null ? null : roomId.trim().toUpperCase(Locale.ROOT);
    }

    @Transactional
    public RoomDto create(CreateRoomRequest req) {
        pruneStaleRooms();
        String id = req != null && req.roomId() != null && !req.roomId().isBlank() ? normalise(req.roomId()) : newRoomId();
        VoiceCallRoom room = repo.findById(id).orElseGet(VoiceCallRoom::new);
        boolean fresh = room.getRoomId() == null || room.getStatus() == RoomStatus.ENDED;
        room.setRoomId(id);
        if (req != null) {
            if (req.jobCode() != null) room.setJobCode(req.jobCode());
            if (req.callerPhone() != null) room.setCallerPhone(req.callerPhone());
            if (req.workerId() != null) {
                try {
                    room.setWorkerId(Long.parseLong(req.workerId().replaceAll("\\D", "")));
                } catch (NumberFormatException ignored) {
                    // worker code without digits — leave unset
                }
            }
        }
        if (fresh) {
            room.setStatus(RoomStatus.RINGING);
            room.setEndedAt(null);
            room.setConnectedAt(null);
            rooms.put(id, new RoomSignal());
        } else {
            rooms.computeIfAbsent(id, k -> new RoomSignal());
        }
        return DtoMapper.room(repo.save(room));
    }

    private RoomSignal signal(String roomId) {
        String id = normalise(roomId);
        RoomSignal s = rooms.get(id);
        if (s != null) return s;
        VoiceCallRoom persisted = repo.findById(id)
                .orElseThrow(() -> new NotFoundException("Room " + roomId + " not found"));
        RoomSignal restored = new RoomSignal();
        restored.status = persisted.getStatus();
        return rooms.computeIfAbsent(id, k -> restored);
    }

    @Transactional(readOnly = true)
    public RoomStateDto state(String roomId, String role, int candidateOffset) {
        RoomSignal s = signal(roomId);
        boolean iAmCaller = role == null || !role.toLowerCase(Locale.ROOT).startsWith("callee");
        List<Map<String, Object>> source = iAmCaller ? s.calleeCandidates : s.callerCandidates;
        List<Map<String, Object>> slice;
        int next;
        synchronized (source) {
            int from = Math.max(0, Math.min(candidateOffset, source.size()));
            slice = new ArrayList<>(source.subList(from, source.size()));
            next = source.size();
        }
        return new RoomStateDto(normalise(roomId), s.status.name(), s.offer, s.answer, slice, next,
                s.status == RoomStatus.ENDED, s.createdAt);
    }

    @Transactional
    public RoomStateDto offer(String roomId, SdpPayload sdp) {
        RoomSignal s = signal(roomId);
        // Candidate lists are NOT cleared: trickle-ICE candidates may legitimately be
        // posted a few ms before the offer request completes. Rooms start fresh on create().
        s.offer = sdpMap(sdp, "offer");
        s.answer = null;
        s.status = RoomStatus.OFFERED;
        persistStatus(roomId, RoomStatus.OFFERED);
        return state(roomId, "caller", 0);
    }

    @Transactional
    public RoomStateDto answer(String roomId, SdpPayload sdp) {
        RoomSignal s = signal(roomId);
        if (s.offer == null) throw new IllegalStateException("Room " + roomId + " has no offer yet");
        s.answer = sdpMap(sdp, "answer");
        s.status = RoomStatus.CONNECTED;
        persistStatus(roomId, RoomStatus.CONNECTED);
        return state(roomId, "callee", 0);
    }

    public int candidate(String roomId, IceCandidatePayload c) {
        RoomSignal s = signal(roomId);
        Map<String, Object> m = new LinkedHashMap<>();
        m.put("candidate", c.candidate());
        m.put("sdpMid", c.sdpMid());
        m.put("sdpMLineIndex", c.sdpMLineIndex());
        if (c.usernameFragment() != null) m.put("usernameFragment", c.usernameFragment());
        List<Map<String, Object>> target = c.role().toLowerCase(Locale.ROOT).startsWith("callee")
                ? s.calleeCandidates : s.callerCandidates;
        synchronized (target) {
            target.add(m);
            return target.size();
        }
    }

    @Transactional
    public RoomDto hangup(String roomId) {
        RoomSignal s = signal(roomId);
        s.status = RoomStatus.ENDED;
        s.endedAt = Instant.now();
        return persistStatus(roomId, RoomStatus.ENDED);
    }

    @Transactional(readOnly = true)
    public List<RoomDto> history() {
        return repo.findTop50ByOrderByCreatedAtDesc().stream().map(DtoMapper::room).toList();
    }

    /**
     * Free in-memory SDP/ICE state: ended rooms after 10 min, abandoned rooms after 6 h.
     * Call history stays in the voice_call_rooms table.
     */
    void pruneStaleRooms() {
        Instant now = Instant.now();
        rooms.entrySet().removeIf(e -> {
            RoomSignal s = e.getValue();
            boolean endedLongAgo = s.status == RoomStatus.ENDED && s.endedAt != null
                    && s.endedAt.isBefore(now.minus(java.time.Duration.ofMinutes(10)));
            boolean abandoned = s.createdAt.isBefore(now.minus(java.time.Duration.ofHours(6)));
            return endedLongAgo || abandoned;
        });
    }

    int activeRoomCount() {
        return rooms.size();
    }

    private RoomDto persistStatus(String roomId, RoomStatus status) {
        VoiceCallRoom room = repo.findById(normalise(roomId)).orElseGet(() -> {
            VoiceCallRoom r = new VoiceCallRoom();
            r.setRoomId(normalise(roomId));
            return r;
        });
        room.setStatus(status);
        if (status == RoomStatus.CONNECTED && room.getConnectedAt() == null) room.setConnectedAt(Instant.now());
        if (status == RoomStatus.ENDED) room.setEndedAt(Instant.now());
        return DtoMapper.room(repo.save(room));
    }

    private static Map<String, String> sdpMap(SdpPayload p, String defType) {
        Map<String, String> m = new LinkedHashMap<>();
        m.put("type", p.type() == null || p.type().isBlank() ? defType : p.type());
        m.put("sdp", p.sdp());
        return m;
    }
}
