package com.kajcall;

import static org.hamcrest.Matchers.greaterThan;
import static org.hamcrest.Matchers.hasSize;
import static org.hamcrest.Matchers.is;
import static org.hamcrest.Matchers.notNullValue;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.http.MediaType;
import org.springframework.test.context.ActiveProfiles;
import org.springframework.test.web.servlet.MockMvc;

/** End-to-end API test on in-memory H2 with the ML service deliberately offline. */
@SpringBootTest
@AutoConfigureMockMvc
@ActiveProfiles("test")
class KajCallApiTest {

    @Autowired
    MockMvc mvc;

    @Autowired
    ObjectMapper json;

    @Test
    void seededWorkersAreServedInTheShapeTheUiExpects() throws Exception {
        mvc.perform(get("/api/workers").param("trade", "Electrician").param("area", "Banani"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].id", is("W-101")))
                .andExpect(jsonPath("$[0].name", is("Sohel Rana")))
                .andExpect(jsonPath("$[0].trade", is("Electrician")))
                .andExpect(jsonPath("$[0].dailyWageBdt", is(1350)))
                .andExpect(jsonPath("$[0].distanceKm", notNullValue()));
    }

    @Test
    void dispatchFallsBackToHeuristicsAndSendsBanglaSms() throws Exception {
        String body = """
                {"callerPhone":"01712-900412","area":"Banani","trade":"Electrician",
                 "transcript":"breaker trip kortese","urgency":"ASAP","maxDailyWageBdt":1600,
                 "qty":1,"strategy":"fastest"}""";
        String res = mvc.perform(post("/api/matching/dispatch").contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status", is("DISPATCHED")))
                .andExpect(jsonPath("$.rankingSource", is("heuristic:fastest")))
                .andExpect(jsonPath("$.matchedWorkers", hasSize(greaterThan(0))))
                .andReturn().getResponse().getContentAsString();
        JsonNode node = json.readTree(res);
        String jobId = node.get("jobId").asText();
        String phone = node.get("matchedWorkers").get(0).get("phone").asText();

        mvc.perform(post("/api/sms/reply").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"from\":\"" + phone + "\",\"body\":\"YES " + jobId + "\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.accepted", is(true)))
                .andExpect(jsonPath("$.jobCode", is(jobId)));
    }

    @Test
    void availabilityToggleAndCalls() throws Exception {
        mvc.perform(patch("/api/workers/W-302/availability").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"available\":false}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.available", is(false)))
                .andExpect(jsonPath("$.status", is("OFFLINE")));
        mvc.perform(post("/api/calls/simulate").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"transcript\":\"pipe leak hocche pani porche\",\"area\":\"Dhanmondi\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.call.trade", is("Plumber")));
        mvc.perform(get("/api/calls")).andExpect(status().isOk()).andExpect(jsonPath("$", hasSize(greaterThan(4))));
    }

    @Test
    void webrtcSignalingRoundTrip() throws Exception {
        String room = json.readTree(mvc.perform(post("/api/webrtc/rooms").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString()).get("roomId").asText();
        mvc.perform(post("/api/webrtc/rooms/" + room + "/offer").contentType(MediaType.APPLICATION_JSON)
                .content("{\"type\":\"offer\",\"sdp\":\"v=0 offer\"}")).andExpect(status().isOk());
        mvc.perform(post("/api/webrtc/rooms/" + room + "/candidate").contentType(MediaType.APPLICATION_JSON)
                .content("{\"role\":\"caller\",\"candidate\":\"candidate:1 1 udp 1 1.2.3.4 5 typ host\",\"sdpMid\":\"0\",\"sdpMLineIndex\":0}"))
                .andExpect(status().isOk());
        mvc.perform(get("/api/webrtc/rooms/" + room).param("role", "callee").param("candidateOffset", "0"))
                .andExpect(jsonPath("$.offer.sdp", is("v=0 offer")))
                .andExpect(jsonPath("$.candidates", hasSize(1)));
        mvc.perform(post("/api/webrtc/rooms/" + room + "/answer").contentType(MediaType.APPLICATION_JSON)
                .content("{\"type\":\"answer\",\"sdp\":\"v=0 answer\"}"))
                .andExpect(jsonPath("$.status", is("CONNECTED")));
        mvc.perform(post("/api/webrtc/rooms/" + room + "/hangup")).andExpect(jsonPath("$.status", is("ENDED")));
    }

    @Test
    void callLifecycleDrivesStatusesAndEvents() throws Exception {
        // Ambiguous call → operator queue, no matching / SMS yet.
        String res = mvc.perform(post("/api/calls/simulate").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"transcript\":\"ekta kaj ache\",\"area\":\"Banani\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.call.status", is("NEEDS_REVIEW")))
                .andExpect(jsonPath("$.dispatch").doesNotExist())
                .andReturn().getResponse().getContentAsString();
        String callId = json.readTree(res).get("call").get("id").asText();

        // Ask to repeat (no audio yet) keeps it in review.
        mvc.perform(post("/api/calls/" + callId + "/override").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"REPEAT\"}"))
                .andExpect(jsonPath("$.call.status", is("NEEDS_REVIEW")))
                .andExpect(jsonPath("$.call.repeatCount", is(1)));

        // Caller repeats → same call re-classified, matched and SMS dispatched.
        String rep = mvc.perform(post("/api/calls/" + callId + "/override").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"REPEAT\",\"transcript\":\"pipe leak hocche basin er pani tank\",\"asrConfidence\":0.9}"))
                .andExpect(jsonPath("$.call.id", is(callId)))
                .andExpect(jsonPath("$.call.trade", is("Plumber")))
                .andExpect(jsonPath("$.call.status", is("SMS_DISPATCHED")))
                .andExpect(jsonPath("$.call.asrAccuracy", is(90)))
                .andExpect(jsonPath("$.call.workers", hasSize(greaterThan(0))))
                .andExpect(jsonPath("$.call.latitude", notNullValue()))
                .andExpect(jsonPath("$.call.workers[0].latitude", notNullValue()))
                .andExpect(jsonPath("$.call.workers[0].longitude", notNullValue()))
                .andReturn().getResponse().getContentAsString();
        JsonNode call = json.readTree(rep).get("call");
        String phone = call.get("workers").get(0).get("phone").asText();

        mvc.perform(post("/api/sms/reply").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"from\":\"" + phone + "\",\"body\":\"YES " + call.get("jobId").asText() + "\"}"))
                .andExpect(jsonPath("$.accepted", is(true)));
        mvc.perform(get("/api/calls/" + callId))
                .andExpect(jsonPath("$.status", is("COMPLETED")))
                .andExpect(jsonPath("$.acceptedCount", is(1)))
                .andExpect(jsonPath("$.completedAt", notNullValue()));

        mvc.perform(get("/api/events").param("limit", "50"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].callId", notNullValue()))
                .andExpect(jsonPath("$[?(@.callId == '" + callId + "' && @.type == 'YES')]", hasSize(1)))
                .andExpect(jsonPath("$[?(@.callId == '" + callId + "' && @.type == 'REPEAT')]", hasSize(1)));
        mvc.perform(get("/api/stats"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.workersTotal", is(25)))
                .andExpect(jsonPath("$.avgSecondsToYes", notNullValue()));
    }

    @Test
    void operatorAssignResumesMatching() throws Exception {
        mvc.perform(post("/api/calls/C-4024/override").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"ASSIGN\",\"trade\":\"Painter\"}"))
                .andExpect(jsonPath("$.call.classifierSource", is("operator-override")))
                .andExpect(jsonPath("$.call.status", is("SMS_DISPATCHED")));
    }

    @Test
    void completedOnlyComesFromWorkerYesAndIsFinal() throws Exception {
        // Operators cannot shortcut to COMPLETED…
        mvc.perform(post("/api/calls/C-4021/override").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"status\":\"COMPLETED\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(get("/api/calls/C-4021")).andExpect(jsonPath("$.status", is("SMS_DISPATCHED")));
        // …and a completed job (seeded C-4023, accepted by W-401) cannot be re-dispatched.
        mvc.perform(post("/api/calls/C-4023/override").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"action\":\"DISPATCH\",\"workerId\":\"W-402\"}"))
                .andExpect(status().isConflict());
        mvc.perform(get("/api/calls/C-4023"))
                .andExpect(jsonPath("$.status", is("COMPLETED")))
                .andExpect(jsonPath("$.acceptedCount", is(1)));
    }

    @Test
    void resetCallsSeedsInitialData() throws Exception {
        mvc.perform(post("/api/calls/simulate").contentType(MediaType.APPLICATION_JSON)
                .content("{\"transcript\":\"pipe leak pani porche\",\"area\":\"Dhanmondi\"}")).andExpect(status().isOk());
        mvc.perform(post("/api/admin/reset-calls"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.seededCalls", is(6)));
        mvc.perform(get("/api/calls"))
                .andExpect(jsonPath("$", hasSize(6)))
                .andExpect(jsonPath("$[?(@.status == 'MATCHED')]", hasSize(1)))
                .andExpect(jsonPath("$[?(@.id == 'C-4021')]", hasSize(1)))
                .andExpect(jsonPath("$[?(@.status == 'COMPLETED' && @.acceptedCount == 1)]", hasSize(2)))
                .andExpect(jsonPath("$[?(@.status == 'NEEDS_REVIEW')]", hasSize(1)));
        mvc.perform(get("/api/workers/W-302")).andExpect(jsonPath("$.available", is(true)));
    }

    @Test
    void webrtcSignalingHandlesRaceConditions() throws Exception {
        String room = json.readTree(mvc.perform(post("/api/webrtc/rooms").contentType(MediaType.APPLICATION_JSON).content("{}"))
                .andReturn().getResponse().getContentAsString()).get("roomId").asText();
        // Trickle ICE can arrive before the offer POST completes: it must be kept, not dropped.
        mvc.perform(post("/api/webrtc/rooms/" + room + "/candidate").contentType(MediaType.APPLICATION_JSON)
                .content("{\"role\":\"caller\",\"candidate\":\"candidate:early\",\"sdpMid\":\"0\",\"sdpMLineIndex\":0}"))
                .andExpect(status().isOk());
        // An answer before any offer is a protocol error (409), not a silent overwrite.
        mvc.perform(post("/api/webrtc/rooms/" + room + "/answer").contentType(MediaType.APPLICATION_JSON)
                .content("{\"type\":\"answer\",\"sdp\":\"v=0 early answer\"}"))
                .andExpect(status().isConflict());
        mvc.perform(post("/api/webrtc/rooms/" + room + "/offer").contentType(MediaType.APPLICATION_JSON)
                .content("{\"type\":\"offer\",\"sdp\":\"v=0 offer\"}")).andExpect(status().isOk());
        mvc.perform(get("/api/webrtc/rooms/" + room).param("role", "callee").param("candidateOffset", "0"))
                .andExpect(jsonPath("$.status", is("OFFERED")))
                .andExpect(jsonPath("$.candidates", hasSize(1)))
                .andExpect(jsonPath("$.candidates[0].candidate", is("candidate:early")))
                .andExpect(jsonPath("$.nextCandidateOffset", is(1)));
        // Incremental polling: nothing new past the offset.
        mvc.perform(get("/api/webrtc/rooms/" + room).param("role", "callee").param("candidateOffset", "1"))
                .andExpect(jsonPath("$.candidates", hasSize(0)));
        mvc.perform(post("/api/webrtc/rooms/" + room + "/hangup")).andExpect(jsonPath("$.status", is("ENDED")));
        mvc.perform(get("/api/webrtc/rooms/" + room).param("role", "callee"))
                .andExpect(jsonPath("$.ended", is(true)));
        // Unknown rooms are a clean 404 (the client stops polling and shows a message).
        mvc.perform(get("/api/webrtc/rooms/KC-NOPE1")).andExpect(status().isNotFound());
        mvc.perform(get("/api/webrtc/rooms").param("x", "1")).andExpect(status().isOk());
    }

    @Test
    void voiceCallsPersistAsrDataAndNeverInventTranscripts() throws Exception {
        // Failed/empty ASR must not turn into a made-up call.
        mvc.perform(post("/api/calls/simulate").contentType(MediaType.APPLICATION_JSON)
                        .content("{\"transcript\":\"  \",\"area\":\"Banani\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(post("/api/calls/simulate")).andExpect(status().isBadRequest());

        String spoken = "ভাই রান্নাঘরের পাইপ লিক করছে পানি পড়ছে";
        String res = mvc.perform(post("/api/calls/simulate").contentType("application/json;charset=UTF-8")
                        .content("{\"transcript\":\"" + spoken + "\",\"area\":\"Dhanmondi\",\"language\":\"Bangla\",\"asrConfidence\":0.87}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.call.transcript", is(spoken)))
                .andExpect(jsonPath("$.call.lang", is("Bangla")))
                .andExpect(jsonPath("$.call.asrAccuracy", is(87)))
                .andExpect(jsonPath("$.call.probabilities", hasSize(greaterThan(0))))
                .andReturn().getResponse().getContentAsString();
        String id = json.readTree(res).get("call").get("id").asText();
        mvc.perform(get("/api/events").param("limit", "60"))
                .andExpect(jsonPath("$[?(@.callId == '" + id + "' && @.type == 'INBOUND')]", hasSize(1)))
                .andExpect(jsonPath("$[?(@.callId == '" + id + "' && @.type == 'ASR')]", hasSize(1)))
                .andExpect(jsonPath("$[?(@.callId == '" + id + "' && @.type == 'CLASSIFIED')]", hasSize(1)));
    }

    @Test
    void healthReportsDatabaseAndMlFallback() throws Exception {
        mvc.perform(get("/api/health"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.status", is("UP")))
                .andExpect(jsonPath("$.ml.reachable", is(false)));
    }
}
