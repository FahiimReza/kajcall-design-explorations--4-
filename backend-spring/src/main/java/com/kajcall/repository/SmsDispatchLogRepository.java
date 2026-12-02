package com.kajcall.repository;

import java.util.List;

import com.kajcall.domain.SmsDispatchLog;
import org.springframework.data.jpa.repository.JpaRepository;

public interface SmsDispatchLogRepository extends JpaRepository<SmsDispatchLog, Long> {

    List<SmsDispatchLog> findByJobCodeOrderBySentAtAsc(String jobCode);

    List<SmsDispatchLog> findTop100ByOrderBySentAtDesc();
}
