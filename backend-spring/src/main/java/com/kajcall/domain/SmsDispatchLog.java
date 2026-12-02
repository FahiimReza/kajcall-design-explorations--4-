package com.kajcall.domain;

import java.time.Instant;

import com.kajcall.domain.Enums.RecipientRole;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;

/** Every SMS sent to a worker or client (simulated gateway, persisted for audit). */
@Entity
@Table(name = "sms_dispatch_logs", indexes = @Index(name = "idx_sms_job", columnList = "jobCode"))
public class SmsDispatchLog {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(length = 16)
    private String jobCode;

    @Column(nullable = false, length = 24)
    private String recipientPhone;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 8)
    private RecipientRole recipientRole;

    @Column(nullable = false, length = 700)
    private String messageBn;

    @Column(length = 24)
    private String deliveryStatus;

    private Instant sentAt;

    @PrePersist
    void onCreate() {
        if (sentAt == null) sentAt = Instant.now();
    }

    public Long getId() { return id; }
    public String getJobCode() { return jobCode; }
    public void setJobCode(String jobCode) { this.jobCode = jobCode; }
    public String getRecipientPhone() { return recipientPhone; }
    public void setRecipientPhone(String recipientPhone) { this.recipientPhone = recipientPhone; }
    public RecipientRole getRecipientRole() { return recipientRole; }
    public void setRecipientRole(RecipientRole recipientRole) { this.recipientRole = recipientRole; }
    public String getMessageBn() { return messageBn; }
    public void setMessageBn(String messageBn) { this.messageBn = messageBn; }
    public String getDeliveryStatus() { return deliveryStatus; }
    public void setDeliveryStatus(String deliveryStatus) { this.deliveryStatus = deliveryStatus; }
    public Instant getSentAt() { return sentAt; }
}
