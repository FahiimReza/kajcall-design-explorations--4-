package com.kajcall.domain;

import jakarta.persistence.AttributeConverter;
import jakarta.persistence.Converter;

/** Persists {@link Trade} as its lowercase ML key (electrical, plumbing, ...). */
@Converter(autoApply = true)
public class TradeConverter implements AttributeConverter<Trade, String> {

    @Override
    public String convertToDatabaseColumn(Trade trade) {
        return trade == null ? null : trade.key();
    }

    @Override
    public Trade convertToEntityAttribute(String value) {
        return value == null ? null : Trade.from(value);
    }
}
