package com.kajcall.domain;

import java.time.Instant;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;

/** One line of the operator Event Stream (backend, ML, SMS or operator action). */
@Entity
@Table(name = "call_events", indexes = @Index(name = "idx_event_created", columnList = "createdAt"))
public class CallEvent {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(length = 16)
    private String callCode;

    /** INBOUND, CLASSIFIED, REVIEW, MATCHED, SMS, YES, OVERRIDE, REPEAT ... */
    @Column(length = 20)
    private String type;

    /** backend | ml | sms | operator */
    @Column(length = 12)
    private String source;

    @Column(nullable = false, length = 400)
    private String message;

    private Boolean warn = Boolean.FALSE;

    private Instant createdAt;

    @PrePersist
    void onCreate() {
        if (createdAt == null) createdAt = Instant.now();
    }

    public Long getId() { return id; }
    public String getCallCode() { return callCode; }
    public void setCallCode(String callCode) { this.callCode = callCode; }
    public String getType() { return type; }
    public void setType(String type) { this.type = type; }
    public String getSource() { return source; }
    public void setSource(String source) { this.source = source; }
    public String getMessage() { return message; }
    public void setMessage(String message) { this.message = message; }
    public Boolean getWarn() { return warn; }
    public void setWarn(Boolean warn) { this.warn = warn; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
