package com.kajcall.service.sms;

/**
 * Adapter boundary for an SMS provider. The default implementation is simulated
 * (no paid trunk); a real gateway (e.g. a Bangladeshi bulk-SMS API) can be
 * dropped in by providing another bean of this type.
 */
public interface SmsGateway {

    /** @return provider delivery status, e.g. "SIMULATED_DELIVERED". */
    String send(String toPhone, String unicodeMessage);

    String providerName();
}
