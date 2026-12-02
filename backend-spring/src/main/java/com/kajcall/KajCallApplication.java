package com.kajcall;

import org.springframework.boot.SpringApplication;
import org.springframework.boot.autoconfigure.SpringBootApplication;
import org.springframework.boot.context.properties.ConfigurationPropertiesScan;

/**
 * KajCall (কাজ কল) — voice-first informal labour matching for Dhaka.
 *
 * <p>Layers: web (REST controllers) → service (use cases) → domain/repository (JPA),
 * with the ML service behind {@link com.kajcall.ml.MlInferencePort} (Adapter pattern)
 * and matching behind {@link com.kajcall.matching.MatchingStrategy} (Strategy pattern).
 */
@SpringBootApplication
@ConfigurationPropertiesScan
public class KajCallApplication {

    public static void main(String[] args) {
        // Hibernate's ByteBuddy only "officially" knows class files up to Java 22.
        // Enabling experimental mode lets the app run on newer JDKs (23-27) too.
        System.setProperty("net.bytebuddy.experimental", "true");
        SpringApplication.run(KajCallApplication.class, args);
    }
}
