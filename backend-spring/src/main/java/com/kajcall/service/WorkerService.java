package com.kajcall.service;

import java.util.Comparator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Optional;

import com.kajcall.domain.Enums.WorkerStatus;
import com.kajcall.domain.Trade;
import com.kajcall.domain.Worker;
import com.kajcall.matching.DhakaAreas;
import com.kajcall.ml.MlInferencePort;
import com.kajcall.repository.WorkerRepository;
import com.kajcall.web.dto.ApiDtos.CreateWorkerRequest;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

@Service
public class WorkerService {

    private final WorkerRepository workers;
    private final MlInferencePort ml;

    public WorkerService(WorkerRepository workers, MlInferencePort ml) {
        this.workers = workers;
        this.ml = ml;
    }

    @Transactional(readOnly = true)
    public List<Worker> list(String area, String trade, Integer maxWage, Boolean availableOnly) {
        Trade t = (trade == null || trade.isBlank() || trade.equalsIgnoreCase("all")) ? null : Trade.from(trade);
        String zone = (area == null || area.isBlank() || area.equalsIgnoreCase("all")) ? null
                : DhakaAreas.resolve(area).zone().toLowerCase(Locale.ROOT);
        return workers.findAll().stream()
                .filter(w -> t == null || w.canDo(t))
                .filter(w -> zone == null || DhakaAreas.resolve(w.getAreaLabel()).zone().toLowerCase(Locale.ROOT).equals(zone))
                .filter(w -> maxWage == null || w.getDailyWage() <= maxWage)
                .filter(w -> availableOnly == null || !availableOnly || Boolean.TRUE.equals(w.getAvailable()))
                .sorted(Comparator.comparing(Worker::getWorkerCode))
                .toList();
    }

    /** Accepts the public code (W-101) or the numeric primary key. */
    @Transactional(readOnly = true)
    public Worker get(String idOrCode) {
        return find(idOrCode).orElseThrow(() -> new NotFoundException("Worker " + idOrCode + " not found"));
    }

    public Optional<Worker> find(String idOrCode) {
        if (idOrCode == null) return Optional.empty();
        Optional<Worker> byCode = workers.findByWorkerCode(idOrCode.trim().toUpperCase(Locale.ROOT));
        if (byCode.isPresent()) return byCode;
        try {
            return workers.findById(Long.parseLong(idOrCode.trim()));
        } catch (NumberFormatException e) {
            return Optional.empty();
        }
    }

    @Transactional
    public Worker create(CreateWorkerRequest req) {
        if (workers.existsByPhoneNumber(req.phoneNumber())) {
            throw new IllegalArgumentException("Phone number already registered: " + req.phoneNumber());
        }
        DhakaAreas.Area area = DhakaAreas.resolve(req.areaLabel());
        Worker w = new Worker();
        w.setFullName(req.fullName());
        w.setPhoneNumber(req.phoneNumber());
        w.setPrimaryTrade(Trade.from(req.primaryTrade()));
        w.setSecondaryTrade(req.secondaryTrade() == null || req.secondaryTrade().isBlank() ? null : Trade.from(req.secondaryTrade()));
        w.setDailyWage(req.dailyWage());
        w.setLatitude(req.latitude() != null ? req.latitude() : area.lat());
        w.setLongitude(req.longitude() != null ? req.longitude() : area.lon());
        w.setAreaLabel(req.areaLabel());
        w.setRating(4.5);
        w.setCompletedJobs(0);
        w.setVerified(false);
        w.setSkillTags(req.skills() == null ? "" : String.join(",", req.skills()));
        Worker saved = workers.save(w);
        saved.setWorkerCode("W-" + (100 + saved.getId()));
        return workers.save(saved);
    }

    @Transactional
    public Worker setAvailability(String idOrCode, boolean available) {
        Worker w = get(idOrCode);
        w.setAvailable(available);
        w.setStatus(available ? WorkerStatus.ACTIVE : WorkerStatus.OFFLINE);
        return workers.save(w);
    }

    @Transactional(readOnly = true)
    public Map<String, Object> skillGap(String idOrCode, String transcript) {
        Worker w = get(idOrCode);
        return ml.recommendSkillGap(w.getPrimaryTrade().key(), w.skillList(), transcript)
                .orElseThrow(() -> new IllegalStateException("ML service (:8001) unavailable for skill-gap recommendations"));
    }
}
