package com.kajcall.web;

import java.util.Map;

import com.kajcall.seed.DataSeeder;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RestController;

/** Maintenance endpoints used by the Admin Monitor's Reset menu. */
@RestController
public class AdminController {

    private final DataSeeder seeder;

    public AdminController(DataSeeder seeder) {
        this.seeder = seeder;
    }

    /**
     * Wipe all calls, events, SMS logs and voice-room history, restore the seeded workers
     * and seed the initial calls (codes restart at C-4021).
     */
    @PostMapping("/api/admin/reset-calls")
    public Map<String, Object> resetCalls() {
        return seeder.resetCalls();
    }
}
