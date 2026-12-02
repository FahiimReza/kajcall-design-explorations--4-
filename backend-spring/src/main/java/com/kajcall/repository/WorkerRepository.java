package com.kajcall.repository;

import java.util.List;
import java.util.Optional;

import com.kajcall.domain.Worker;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

public interface WorkerRepository extends JpaRepository<Worker, Long> {

    Optional<Worker> findByWorkerCode(String workerCode);

    Optional<Worker> findByPhoneNumber(String phoneNumber);

    @Query("select w from Worker w where w.available = true")
    List<Worker> findAvailable();

    boolean existsByPhoneNumber(String phoneNumber);
}
