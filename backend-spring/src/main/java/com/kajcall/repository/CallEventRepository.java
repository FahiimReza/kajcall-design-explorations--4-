package com.kajcall.repository;

import java.util.List;

import com.kajcall.domain.CallEvent;
import org.springframework.data.domain.Pageable;
import org.springframework.data.jpa.repository.JpaRepository;

public interface CallEventRepository extends JpaRepository<CallEvent, Long> {

    List<CallEvent> findAllByOrderByCreatedAtDescIdDesc(Pageable page);
}
