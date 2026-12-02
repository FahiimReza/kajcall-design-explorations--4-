package com.kajcall.domain;

import java.time.Instant;

import com.kajcall.domain.Enums.RoomStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;

/** Persisted history of a browser-to-browser WebRTC voice call. */
@Entity
@Table(name = "voice_call_rooms")
public class VoiceCallRoom {

    @Id
    @Column(length = 16)
    private String roomId;

    @Column(length = 16)
    private String jobCode;

    @Column(length = 24)
    private String callerPhone;

    private Long workerId;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 12)
    private RoomStatus status = RoomStatus.RINGING;

    private Instant createdAt;

    private Instant connectedAt;

    private Instant endedAt;

    @PrePersist
    void onCreate() {
        if (createdAt == null) createdAt = Instant.now();
    }

    public String getRoomId() { return roomId; }
    public void setRoomId(String roomId) { this.roomId = roomId; }
    public String getJobCode() { return jobCode; }
    public void setJobCode(String jobCode) { this.jobCode = jobCode; }
    public String getCallerPhone() { return callerPhone; }
    public void setCallerPhone(String callerPhone) { this.callerPhone = callerPhone; }
    public Long getWorkerId() { return workerId; }
    public void setWorkerId(Long workerId) { this.workerId = workerId; }
    public RoomStatus getStatus() { return status; }
    public void setStatus(RoomStatus status) { this.status = status; }
    public Instant getCreatedAt() { return createdAt; }
    public Instant getConnectedAt() { return connectedAt; }
    public void setConnectedAt(Instant connectedAt) { this.connectedAt = connectedAt; }
    public Instant getEndedAt() { return endedAt; }
    public void setEndedAt(Instant endedAt) { this.endedAt = endedAt; }
}
