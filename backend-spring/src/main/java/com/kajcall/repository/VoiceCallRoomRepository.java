package com.kajcall.repository;

import java.util.List;

import com.kajcall.domain.VoiceCallRoom;
import org.springframework.data.jpa.repository.JpaRepository;

public interface VoiceCallRoomRepository extends JpaRepository<VoiceCallRoom, String> {

    List<VoiceCallRoom> findTop50ByOrderByCreatedAtDesc();
}
