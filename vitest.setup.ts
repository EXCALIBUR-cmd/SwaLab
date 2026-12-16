// Unit tests get their own throwaway secrets (never used anywhere else).
process.env.PIN_PEPPER ||= "test-pepper-test-pepper-test-pepper-0123456789";
process.env.DATA_KEY ||= Buffer.alloc(32, 7).toString("base64");
