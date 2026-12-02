package com.kajcall.config;

import java.time.Duration;

import io.netty.channel.ChannelOption;
import org.springframework.context.annotation.Bean;
import org.springframework.context.annotation.Configuration;
import org.springframework.http.client.reactive.ReactorClientHttpConnector;
import org.springframework.web.reactive.function.client.ExchangeStrategies;
import org.springframework.web.reactive.function.client.WebClient;
import org.springframework.web.servlet.config.annotation.CorsRegistry;
import org.springframework.web.servlet.config.annotation.WebMvcConfigurer;
import reactor.netty.http.client.HttpClient;

/**
 * Global CORS for the Vite frontend and the {@link WebClient} used by the ML adapter.
 */
@Configuration
public class WebConfig implements WebMvcConfigurer {

    private final KajCallProperties props;

    public WebConfig(KajCallProperties props) {
        this.props = props;
    }

    @Override
    public void addCorsMappings(CorsRegistry registry) {
        registry.addMapping("/api/**")
                .allowedOrigins(props.cors().allowedOrigins().toArray(String[]::new))
                // LAN devices (phones) hitting the Vite dev server on 192.168.x.x / 10.x.x.x
                .allowedOriginPatterns("http://192.168.*.*:*", "https://192.168.*.*:*", "http://10.*.*.*:*", "https://10.*.*.*:*")
                .allowedMethods("GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS")
                .allowedHeaders("*")
                .maxAge(3600);
    }

    @Bean
    public WebClient mlWebClient(WebClient.Builder builder) {
        KajCallProperties.Ml ml = props.ml();
        HttpClient http = HttpClient.create()
                .option(ChannelOption.CONNECT_TIMEOUT_MILLIS, ml.connectTimeoutMs())
                .responseTimeout(Duration.ofMillis(ml.readTimeoutMs()));
        return builder
                .baseUrl(ml.baseUrl())
                .clientConnector(new ReactorClientHttpConnector(http))
                .exchangeStrategies(ExchangeStrategies.builder()
                        .codecs(c -> c.defaultCodecs().maxInMemorySize(4 * 1024 * 1024))
                        .build())
                .build();
    }
}
