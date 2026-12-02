package com.kajcall.service;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import com.kajcall.domain.CallSession;
import com.kajcall.domain.Enums.CallStatus;
import com.kajcall.domain.Enums.RecipientRole;
import com.kajcall.domain.Enums.WorkerStatus;
import com.kajcall.domain.SmsDispatchLog;
import com.kajcall.domain.Trade;
import com.kajcall.domain.Worker;
import com.kajcall.matching.DhakaAreas;
import com.kajcall.repository.CallSessionRepository;
import com.kajcall.repository.SmsDispatchLogRepository;
import com.kajcall.repository.WorkerRepository;
import com.kajcall.service.sms.SmsGateway;
import com.kajcall.web.dto.ApiDtos.SmsLogDto;
import com.kajcall.web.dto.ApiDtos.SmsReplyResponse;
import com.kajcall.web.dto.DtoMapper;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Bangla SMS composition, dispatch logging and the "YES J-1021" reply handshake. */
@Service
public class SmsService {

    private static final Pattern YES = Pattern.compile("^\\s*(YES|Y|HA|HAN|হ্যাঁ|জি)\\s*#?\\s*(J-?\\d+)?", Pattern.CASE_INSENSITIVE);
    private static final Pattern NO = Pattern.compile("^\\s*(NO|N|NA|না)\\b", Pattern.CASE_INSENSITIVE);

    private final SmsGateway gateway;
    private final SmsDispatchLogRepository logs;
    private final WorkerRepository workers;
    private final CallSessionRepository calls;
    private final EventService events;

    public SmsService(SmsGateway gateway, SmsDispatchLogRepository logs, WorkerRepository workers,
                      CallSessionRepository calls, EventService events) {
        this.gateway = gateway;
        this.logs = logs;
        this.workers = workers;
        this.calls = calls;
        this.events = events;
    }

    // ---------------------------------------------------------------- templates

    public static String toBanglaDigits(String s) {
        StringBuilder sb = new StringBuilder();
        for (char c : s.toCharArray()) sb.append(c >= '0' && c <= '9' ? (char) ('০' + (c - '0')) : c);
        return sb.toString();
    }

    public String workerJobSms(String jobCode, Trade trade, String area, double distanceKm, int wage, String urgency) {
        String areaBn = DhakaAreas.resolve(area).bangla();
        String urg = urgency == null || urgency.equalsIgnoreCase("ASAP") ? "জরুরি! এখনই।"
                : urgency.equalsIgnoreCase("Today") ? "আজকের মধ্যে।" : "নির্ধারিত সময়ে।";
        return "কাজকল: নতুন কাজ #" + jobCode + " – " + trade.bangla() + ", " + areaBn + " ("
                + toBanglaDigits(String.format(Locale.ROOT, "%.1f", distanceKm)) + " কিমি দূরে)। দৈনিক ৳" + wage + "। "
                + urg + " নিতে রিপ্লাই দিন: YES " + jobCode;
    }

    public String clientConfirmSms(Worker w, int etaMin) {
        return "কাজকল: " + w.getPrimaryTrade().bangla() + " " + w.getFullName() + " আপনার কাজ নিয়েছেন। ফোন: "
                + w.getPhoneNumber() + "। দৈনিক ৳" + w.getDailyWage() + ", প্রায় " + toBanglaDigits(String.valueOf(etaMin))
                + " মিনিটে পৌঁছাবেন।";
    }

    // ---------------------------------------------------------------- dispatch

    @Transactional
    public SmsDispatchLog send(String jobCode, String phone, RecipientRole role, String message) {
        SmsDispatchLog log = new SmsDispatchLog();
        log.setJobCode(jobCode);
        log.setRecipientPhone(phone);
        log.setRecipientRole(role);
        log.setMessageBn(message);
        log.setDeliveryStatus(gateway.send(phone, message));
        return logs.save(log);
    }

    @Transactional(readOnly = true)
    public List<SmsLogDto> recent(String jobCode) {
        List<SmsDispatchLog> list = jobCode == null || jobCode.isBlank()
                ? logs.findTop100ByOrderBySentAtDesc()
                : logs.findByJobCodeOrderBySentAtAsc(jobCode);
        return list.stream().map(DtoMapper::sms).toList();
    }

    // ---------------------------------------------------------------- replies

    /** Handle an inbound worker SMS: "YES J-1021" accepts the job (first YES wins). */
    @Transactional
    public SmsReplyResponse handleReply(String from, String body) {
        Worker worker = workers.findByPhoneNumber(from.trim()).orElse(null);
        Matcher yes = YES.matcher(body);
        if (NO.matcher(body).find()) {
            return new SmsReplyResponse(false, null, "Worker declined", worker == null ? null : DtoMapper.worker(worker), null, List.of());
        }
        if (!yes.find()) {
            return new SmsReplyResponse(false, null, "Unrecognised reply. Use: YES J-1234", null, null, List.of());
        }
        if (worker == null) {
            return new SmsReplyResponse(false, null, "Sender " + from + " is not a registered worker", null, null, List.of());
        }
        String jobCode = yes.group(2);
        CallSession call = null;
        if (jobCode != null) {
            String normalised = jobCode.toUpperCase(Locale.ROOT).replace("J", "J-").replace("J--", "J-");
            call = calls.findByJobCode(normalised).orElse(null);
            jobCode = normalised;
        }
        if (call == null) {
            // Most recent open job this worker was alerted about.
            call = logs.findTop100ByOrderBySentAtDesc().stream()
                    .filter(l -> l.getRecipientPhone().equals(worker.getPhoneNumber()) && l.getRecipientRole() == RecipientRole.WORKER)
                    .map(l -> calls.findByJobCode(l.getJobCode()).orElse(null))
                    .filter(c -> c != null && c.getStatus() != CallStatus.COMPLETED)
                    .findFirst().orElse(null);
        }
        if (call == null) {
            return new SmsReplyResponse(false, jobCode, "Job not found", DtoMapper.worker(worker), null, List.of());
        }
        if (call.getAssignedWorkerId() != null && !call.getAssignedWorkerId().equals(worker.getId())) {
            events.record(call.getCallCode(), "YES_LATE", "sms", worker.getFullName() + " replied YES · job already taken", true);
            SmsDispatchLog sorry = send(call.getJobCode(), worker.getPhoneNumber(), RecipientRole.WORKER,
                    "কাজকল: দুঃখিত, কাজ #" + call.getJobCode() + " অন্য কর্মী নিয়েছেন। পরের কাজের জন্য অপেক্ষা করুন।");
            return new SmsReplyResponse(false, call.getJobCode(), "Job already taken", DtoMapper.worker(worker), null,
                    List.of(DtoMapper.sms(sorry)));
        }

        call.setAssignedWorkerId(worker.getId());
        call.setStatus(CallStatus.COMPLETED);
        call.setCompletedAt(java.time.Instant.now());
        // Make sure the accepting worker is on the call's ranked list (radar shows the ✓).
        String codes = call.getMatchedWorkerCodes() == null ? "" : call.getMatchedWorkerCodes();
        if (!java.util.Arrays.asList(codes.split(",")).contains(worker.getWorkerCode())) {
            call.setMatchedWorkerCodes(codes.isBlank() ? worker.getWorkerCode() : worker.getWorkerCode() + "," + codes);
        }
        calls.save(call);
        events.record(call.getCallCode(), "YES", "sms", worker.getFullName() + " replied YES · Connected", false);
        worker.setStatus(WorkerStatus.BUSY);
        worker.setAvailable(false);
        worker.setCompletedJobs((worker.getCompletedJobs() == null ? 0 : worker.getCompletedJobs()) + 1);
        workers.save(worker);

        double lat = call.getLatitude() == null ? worker.getLatitude() : call.getLatitude();
        double lon = call.getLongitude() == null ? worker.getLongitude() : call.getLongitude();
        int eta = com.kajcall.matching.GeoUtils.etaMinutes(
                com.kajcall.matching.GeoUtils.haversineKm(lat, lon, worker.getLatitude(), worker.getLongitude()));
        String clientSms = clientConfirmSms(worker, eta);
        List<SmsLogDto> sent = new ArrayList<>();
        sent.add(DtoMapper.sms(send(call.getJobCode(), worker.getPhoneNumber(), RecipientRole.WORKER,
                "কাজকল: ধন্যবাদ! কাজ #" + call.getJobCode() + " আপনার। ক্লায়েন্ট: " + call.getCallerPhone() + "।")));
        if (call.getCallerPhone() != null) {
            sent.add(DtoMapper.sms(send(call.getJobCode(), call.getCallerPhone(), RecipientRole.CLIENT, clientSms)));
            events.record(call.getCallCode(), "CLIENT_SMS", "sms", "Client SMS sent · ETA " + eta + " min", false);
        }
        return new SmsReplyResponse(true, call.getJobCode(), "Accepted", DtoMapper.worker(worker), clientSms, sent);
    }
}
