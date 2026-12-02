package com.kajcall.service.sms;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.stereotype.Component;

/** Zero-cost SMS gateway: logs the message; persistence is done by {@code SmsService}. */
@Component
public class SimulatedSmsGateway implements SmsGateway {

    private static final Logger log = LoggerFactory.getLogger(SimulatedSmsGateway.class);

    @Override
    public String send(String toPhone, String unicodeMessage) {
        log.info("[SMS → {}] {}", toPhone, unicodeMessage);
        return "SIMULATED_DELIVERED";
    }

    @Override
    public String providerName() {
        return "simulated";
    }
}
