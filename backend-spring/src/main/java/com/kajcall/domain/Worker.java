package com.kajcall.domain;

import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import com.kajcall.domain.Enums.WorkerStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Index;
import jakarta.persistence.PrePersist;
import jakarta.persistence.PreUpdate;
import jakarta.persistence.Table;

/** A registered informal worker (রাজমিস্ত্রি, ইলেকট্রিশিয়ান, ...) in the Dhaka pool. */
@Entity
@Table(name = "workers", indexes = {
        @Index(name = "idx_worker_trade", columnList = "primaryTrade"),
        @Index(name = "idx_worker_status", columnList = "status")
})
public class Worker {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** Public identifier used by the UI and SMS flow, e.g. {@code W-101}. */
    @Column(unique = true, length = 16)
    private String workerCode;

    @Column(nullable = false, length = 120)
    private String fullName;

    @Column(nullable = false, unique = true, length = 20)
    private String phoneNumber;

    @Column(nullable = false, length = 20)
    private Trade primaryTrade;

    @Column(length = 20)
    private Trade secondaryTrade;

    /** Expected daily wage in BDT. */
    @Column(nullable = false)
    private Integer dailyWage;

    @Column(nullable = false)
    private Double latitude;

    @Column(nullable = false)
    private Double longitude;

    /** Human area label, e.g. "Mirpur 10", "Uttara Sector 7". */
    @Column(nullable = false, length = 60)
    private String areaLabel;

    @Enumerated(EnumType.STRING)
    @Column(nullable = false, length = 12)
    private WorkerStatus status = WorkerStatus.ACTIVE;

    @Column(nullable = false)
    private Boolean available = Boolean.TRUE;

    private Double rating = 4.5;

    /** HMM-derived probability that the next job is completed on time (0..1). */
    private Double reliabilityScore = 0.65;

    private Integer completedJobs = 0;

    private Boolean verified = Boolean.TRUE;

    /** Comma-separated skill tags matching the ML vocabulary (e.g. wiring_db_board). */
    @Column(length = 400)
    private String skillTags = "";

    /** Comma-separated job outcome history for the HMM (completed_on_time, no_show, ...). */
    @Column(length = 1000)
    private String jobHistory = "";

    private Instant updatedAt;

    @PrePersist
    @PreUpdate
    void touch() {
        updatedAt = Instant.now();
        if (status == WorkerStatus.OFFLINE || status == WorkerStatus.BUSY) {
            available = Boolean.FALSE;
        }
    }

    public List<String> skillList() {
        if (skillTags == null || skillTags.isBlank()) return new ArrayList<>();
        return new ArrayList<>(Arrays.stream(skillTags.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList());
    }

    public List<String> historyList() {
        if (jobHistory == null || jobHistory.isBlank()) return new ArrayList<>();
        return new ArrayList<>(Arrays.stream(jobHistory.split(",")).map(String::trim).filter(s -> !s.isEmpty()).toList());
    }

    public void appendHistory(String outcome) {
        List<String> h = historyList();
        h.add(outcome);
        if (h.size() > 30) h = h.subList(h.size() - 30, h.size());
        jobHistory = String.join(",", h);
    }

    public boolean canDo(Trade trade) {
        return primaryTrade == trade || secondaryTrade == trade;
    }

    // ---- getters / setters -------------------------------------------------

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getWorkerCode() { return workerCode; }
    public void setWorkerCode(String workerCode) { this.workerCode = workerCode; }
    public String getFullName() { return fullName; }
    public void setFullName(String fullName) { this.fullName = fullName; }
    public String getPhoneNumber() { return phoneNumber; }
    public void setPhoneNumber(String phoneNumber) { this.phoneNumber = phoneNumber; }
    public Trade getPrimaryTrade() { return primaryTrade; }
    public void setPrimaryTrade(Trade primaryTrade) { this.primaryTrade = primaryTrade; }
    public Trade getSecondaryTrade() { return secondaryTrade; }
    public void setSecondaryTrade(Trade secondaryTrade) { this.secondaryTrade = secondaryTrade; }
    public Integer getDailyWage() { return dailyWage; }
    public void setDailyWage(Integer dailyWage) { this.dailyWage = dailyWage; }
    public Double getLatitude() { return latitude; }
    public void setLatitude(Double latitude) { this.latitude = latitude; }
    public Double getLongitude() { return longitude; }
    public void setLongitude(Double longitude) { this.longitude = longitude; }
    public String getAreaLabel() { return areaLabel; }
    public void setAreaLabel(String areaLabel) { this.areaLabel = areaLabel; }
    public WorkerStatus getStatus() { return status; }
    public void setStatus(WorkerStatus status) { this.status = status; }
    public Boolean getAvailable() { return available; }
    public void setAvailable(Boolean available) { this.available = available; }
    public Double getRating() { return rating; }
    public void setRating(Double rating) { this.rating = rating; }
    public Double getReliabilityScore() { return reliabilityScore; }
    public void setReliabilityScore(Double reliabilityScore) { this.reliabilityScore = reliabilityScore; }
    public Integer getCompletedJobs() { return completedJobs; }
    public void setCompletedJobs(Integer completedJobs) { this.completedJobs = completedJobs; }
    public Boolean getVerified() { return verified; }
    public void setVerified(Boolean verified) { this.verified = verified; }
    public String getSkillTags() { return skillTags; }
    public void setSkillTags(String skillTags) { this.skillTags = skillTags; }
    public String getJobHistory() { return jobHistory; }
    public void setJobHistory(String jobHistory) { this.jobHistory = jobHistory; }
    public Instant getUpdatedAt() { return updatedAt; }
}
