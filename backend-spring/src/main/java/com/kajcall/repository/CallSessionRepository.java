package com.kajcall.repository;

import java.util.List;
import java.util.Optional;

import com.kajcall.domain.CallSession;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CallSessionRepository extends JpaRepository<CallSession, Long> {

    Optional<CallSession> findByCallCode(String callCode);

    Optional<CallSession> findByJobCode(String jobCode);

    List<CallSession> findTop50ByOrderByCreatedAtDesc();
}
