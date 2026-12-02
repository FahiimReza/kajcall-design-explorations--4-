package com.kajcall.web;

import java.util.List;
import java.util.Map;

import com.kajcall.service.SignalingService;
import com.kajcall.web.dto.ApiDtos.CreateRoomRequest;
import com.kajcall.web.dto.ApiDtos.IceCandidatePayload;
import com.kajcall.web.dto.ApiDtos.RoomDto;
import com.kajcall.web.dto.ApiDtos.RoomStateDto;
import com.kajcall.web.dto.ApiDtos.SdpPayload;
import jakarta.validation.Valid;
import org.springframework.http.HttpStatus;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

/**
 * Free WebRTC voice: SDP offer/answer + trickle-ICE exchange over plain HTTP
 * polling. Media flows peer-to-peer (STUN stun.l.google.com:19302); no telephony
 * trunk or paid service is involved.
 */
@RestController
@RequestMapping("/api/webrtc")
public class CallSignalingController {

    private final SignalingService signaling;

    public CallSignalingController(SignalingService signaling) {
        this.signaling = signaling;
    }

    @PostMapping("/rooms")
    @ResponseStatus(HttpStatus.CREATED)
    public RoomDto create(@RequestBody(required = false) CreateRoomRequest req) {
        return signaling.create(req);
    }

    @GetMapping("/rooms")
    public List<RoomDto> history() {
        return signaling.history();
    }

    /** Poll: returns offer/answer and the other side's ICE candidates from candidateOffset. */
    @GetMapping("/rooms/{roomId}")
    public RoomStateDto state(@PathVariable String roomId,
                              @RequestParam(defaultValue = "0") int candidateOffset,
                              @RequestParam(defaultValue = "caller") String role) {
        return signaling.state(roomId, role, candidateOffset);
    }

    @PostMapping("/rooms/{roomId}/offer")
    public RoomStateDto offer(@PathVariable String roomId, @Valid @RequestBody SdpPayload sdp) {
        return signaling.offer(roomId, sdp);
    }

    @PostMapping("/rooms/{roomId}/answer")
    public RoomStateDto answer(@PathVariable String roomId, @Valid @RequestBody SdpPayload sdp) {
        return signaling.answer(roomId, sdp);
    }

    @PostMapping("/rooms/{roomId}/candidate")
    public Map<String, Object> candidate(@PathVariable String roomId, @Valid @RequestBody IceCandidatePayload c) {
        return Map.of("roomId", roomId, "count", signaling.candidate(roomId, c));
    }

    @PostMapping("/rooms/{roomId}/hangup")
    public RoomDto hangup(@PathVariable String roomId) {
        return signaling.hangup(roomId);
    }
}
