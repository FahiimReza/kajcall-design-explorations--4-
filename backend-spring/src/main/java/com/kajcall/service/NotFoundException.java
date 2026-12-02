package com.kajcall.service;

/** Thrown when a worker, call, job or room does not exist (mapped to HTTP 404). */
public class NotFoundException extends RuntimeException {

    public NotFoundException(String message) {
        super(message);
    }
}
