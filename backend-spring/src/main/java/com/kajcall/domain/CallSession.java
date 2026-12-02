package com.kajcall.domain;

import java.time.Instant;

import com.kajcall.domain.Enums.CallLanguage;
import com.kajcall.domain.Enums.CallStatus;
import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.EnumType;
import jakarta.persistence.Enumerated;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.PrePersist;
import jakarta.persistence.Table;

/** One caller request to the 12724 hotline and the job it created. */
@Entity
@Table(name = "call_sessions")
public class CallSession {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    /** e.g. C-4021 */
    @Column(unique = true, length = 16)
    private String callCode;

    /** e.g. J-1021 */
    @Column(unique = true, length = 16)
    private String jobCode;

    @Column(length = 24)
    private String callerPhone;

    @Column(length = 60)
    private String area;

    private Double latitude;
    private Double longitude;

    @Enumerated(EnumType.STRING)
    @Column(length = 12)
    private CallLanguage language = CallLanguage.BANGLISH;

    @Column(length = 2000)
    private String transcript;

    @Column(length = 20)
    private Trade predictedTrade;

    /** Classifier confidence 0..1. */
    private Double confidence;

    private Boolean guardrailFlagged = Boolean.FALSE;

    private Boolean implicitMatch = Boolean.FALSE;

    private Boolean urgent = Boolean.FALSE;

    /** Max daily wage the caller will pay (BDT). */
    private Integer offeredWage;

    @Column(length = 300)
    private String cues;

    @Column(length = 80)
    private String classifierSource;

    @Enumerated(EnumType.STRING)
    @Column(length = 16)
    private CallStatus status = CallStatus.LIVE;

    private Long assignedWorkerId;

    /** Top-4 trade probabilities as JSON [{trade,label,score}] for the UI bars. */
    @Column(length = 2000)
    private String probabilitiesJson;

    /** Ranked worker codes (CSV, best first) from the last matching run. */
    @Column(length = 200)
    private String matchedWorkerCodes;

    private Integer smsSentCount = 0;

    /** Whisper confidence 0..1; null when the transcript was typed. */
    private Double asrConfidence;

    private Integer qty = 1;

    private Integer repeatCount = 0;

    private Integer poolTotal;
    private Integer tradeCount;
    private Integer radiusCount;

    private Instant matchedAt;
    private Instant dispatchedAt;
    private Instant completedAt;

    private Instant createdAt;

    @PrePersist
    void onCreate() {
        if (createdAt == null) createdAt = Instant.now();
    }

    public Long getId() { return id; }
    public void setId(Long id) { this.id = id; }
    public String getCallCode() { return callCode; }
    public void setCallCode(String callCode) { this.callCode = callCode; }
    public String getJobCode() { return jobCode; }
    public void setJobCode(String jobCode) { this.jobCode = jobCode; }
    public String getCallerPhone() { return callerPhone; }
    public void setCallerPhone(String callerPhone) { this.callerPhone = callerPhone; }
    public String getArea() { return area; }
    public void setArea(String area) { this.area = area; }
    public Double getLatitude() { return latitude; }
    public void setLatitude(Double latitude) { this.latitude = latitude; }
    public Double getLongitude() { return longitude; }
    public void setLongitude(Double longitude) { this.longitude = longitude; }
    public CallLanguage getLanguage() { return language; }
    public void setLanguage(CallLanguage language) { this.language = language; }
    public String getTranscript() { return transcript; }
    public void setTranscript(String transcript) { this.transcript = transcript; }
    public Trade getPredictedTrade() { return predictedTrade; }
    public void setPredictedTrade(Trade predictedTrade) { this.predictedTrade = predictedTrade; }
    public Double getConfidence() { return confidence; }
    public void setConfidence(Double confidence) { this.confidence = confidence; }
    public Boolean getGuardrailFlagged() { return guardrailFlagged; }
    public void setGuardrailFlagged(Boolean guardrailFlagged) { this.guardrailFlagged = guardrailFlagged; }
    public Boolean getImplicitMatch() { return implicitMatch; }
    public void setImplicitMatch(Boolean implicitMatch) { this.implicitMatch = implicitMatch; }
    public Boolean getUrgent() { return urgent; }
    public void setUrgent(Boolean urgent) { this.urgent = urgent; }
    public Integer getOfferedWage() { return offeredWage; }
    public void setOfferedWage(Integer offeredWage) { this.offeredWage = offeredWage; }
    public String getCues() { return cues; }
    public void setCues(String cues) { this.cues = cues; }
    public String getClassifierSource() { return classifierSource; }
    public void setClassifierSource(String classifierSource) { this.classifierSource = classifierSource; }
    public CallStatus getStatus() { return status; }
    public void setStatus(CallStatus status) { this.status = status; }
    public Long getAssignedWorkerId() { return assignedWorkerId; }
    public void setAssignedWorkerId(Long assignedWorkerId) { this.assignedWorkerId = assignedWorkerId; }
    public String getProbabilitiesJson() { return probabilitiesJson; }
    public void setProbabilitiesJson(String probabilitiesJson) { this.probabilitiesJson = probabilitiesJson; }
    public String getMatchedWorkerCodes() { return matchedWorkerCodes; }
    public void setMatchedWorkerCodes(String matchedWorkerCodes) { this.matchedWorkerCodes = matchedWorkerCodes; }
    public Integer getSmsSentCount() { return smsSentCount; }
    public void setSmsSentCount(Integer smsSentCount) { this.smsSentCount = smsSentCount; }
    public Double getAsrConfidence() { return asrConfidence; }
    public void setAsrConfidence(Double asrConfidence) { this.asrConfidence = asrConfidence; }
    public Integer getQty() { return qty; }
    public void setQty(Integer qty) { this.qty = qty; }
    public Integer getRepeatCount() { return repeatCount; }
    public void setRepeatCount(Integer repeatCount) { this.repeatCount = repeatCount; }
    public Integer getPoolTotal() { return poolTotal; }
    public void setPoolTotal(Integer poolTotal) { this.poolTotal = poolTotal; }
    public Integer getTradeCount() { return tradeCount; }
    public void setTradeCount(Integer tradeCount) { this.tradeCount = tradeCount; }
    public Integer getRadiusCount() { return radiusCount; }
    public void setRadiusCount(Integer radiusCount) { this.radiusCount = radiusCount; }
    public Instant getMatchedAt() { return matchedAt; }
    public void setMatchedAt(Instant matchedAt) { this.matchedAt = matchedAt; }
    public Instant getDispatchedAt() { return dispatchedAt; }
    public void setDispatchedAt(Instant dispatchedAt) { this.dispatchedAt = dispatchedAt; }
    public Instant getCompletedAt() { return completedAt; }
    public void setCompletedAt(Instant completedAt) { this.completedAt = completedAt; }
    public Instant getCreatedAt() { return createdAt; }
    public void setCreatedAt(Instant createdAt) { this.createdAt = createdAt; }
}
