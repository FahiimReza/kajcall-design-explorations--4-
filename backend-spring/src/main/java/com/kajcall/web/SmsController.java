package com.kajcall.web;

import java.util.List;

import com.kajcall.domain.Enums.RecipientRole;
import com.kajcall.service.SmsService;
import com.kajcall.web.dto.ApiDtos.SmsDispatchRequest;
import com.kajcall.web.dto.ApiDtos.SmsLogDto;
import com.kajcall.web.dto.ApiDtos.SmsReplyRequest;
import com.kajcall.web.dto.ApiDtos.SmsReplyResponse;
import com.kajcall.web.dto.DtoMapper;
import jakarta.validation.Valid;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;

@RestController
@RequestMapping("/api/sms")
public class SmsController {

    private final SmsService sms;

    public SmsController(SmsService sms) {
        this.sms = sms;
    }

    @PostMapping("/dispatch")
    public SmsLogDto dispatch(@Valid @RequestBody SmsDispatchRequest req) {
        RecipientRole role = req.recipientRole() == null ? RecipientRole.WORKER
                : RecipientRole.valueOf(req.recipientRole().trim().toUpperCase());
        return DtoMapper.sms(sms.send(req.jobCode(), req.recipientPhone(), role, req.messageBn()));
    }

    /** Inbound worker reply, e.g. {"from":"01711-234801","body":"YES J-1021"}. */
    @PostMapping("/reply")
    public SmsReplyResponse reply(@Valid @RequestBody SmsReplyRequest req) {
        return sms.handleReply(req.from(), req.body());
    }

    @GetMapping("/logs")
    public List<SmsLogDto> logs(@RequestParam(required = false) String jobCode) {
        return sms.recent(jobCode);
    }
}
