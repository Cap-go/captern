import CommonCrypto
import CryptoKit
import Foundation

public enum PayloadCryptoError: Error {
    case invalidKeyLength
    case invalidBase64
    case invalidIV
    case cryptoFailure(Int32)
    case invalidUTF8
}

public enum PayloadCrypto {
    private static func keyBytes(from key: String) -> Data {
        let utf8 = Data(key.utf8)
        if utf8.count == 16 || utf8.count == 24 || utf8.count == 32 {
            return utf8
        }
        // Derive fixed 32-byte key when passphrase isn't exact AES byte length
        let digest = SHA256.hash(data: utf8)
        return Data(digest)
    }

    public static func encryptJSON(
        _ object: [String: Any],
        key: String,
        ivString: String? = nil,
        algorithm: EncryptionAlgorithm = .aesCbc
    ) throws -> (ciphertext: String, iv: String) {
        let jsonData = try JSONSerialization.data(withJSONObject: object, options: [])
        let keyData = keyBytes(from: key)

        switch algorithm {
        case .aesGcm:
            let nonce: AES.GCM.Nonce
            if let ivString, let ivData = Data(base64Encoded: ivString), ivData.count == 12 {
                nonce = try AES.GCM.Nonce(data: ivData)
            } else {
                nonce = AES.GCM.Nonce()
            }
            let sealed = try AES.GCM.seal(jsonData, using: SymmetricKey(data: keyData), nonce: nonce)
            guard let combined = sealed.combined else {
                throw PayloadCryptoError.cryptoFailure(-1)
            }
            // Standard Bark/RingOps GCM convention: base64(ciphertext + tag) + base64(12-byte nonce)
            let cipherAndTag = sealed.ciphertext + sealed.tag
            _ = combined
            return (cipherAndTag.base64EncodedString(), Data(nonce).base64EncodedString())

        case .aesCbc:
            let ivData: Data
            if let ivString {
                if let decoded = Data(base64Encoded: ivString), decoded.count == kCCBlockSizeAES128 {
                    ivData = decoded
                } else {
                    let utf8 = Data(ivString.utf8)
                    guard utf8.count == kCCBlockSizeAES128 else {
                        throw PayloadCryptoError.invalidIV
                    }
                    ivData = utf8
                }
            } else {
                var randomBytes = [UInt8](repeating: 0, count: kCCBlockSizeAES128)
                _ = SecRandomCopyBytes(kSecRandomDefault, randomBytes.count, &randomBytes)
                ivData = Data(randomBytes)
            }

            let bufferSize = jsonData.count + kCCBlockSizeAES128
            var encrypted = Data(count: bufferSize)
            var outLength: size_t = 0

            let status = encrypted.withUnsafeMutableBytes { outBytes in
                jsonData.withUnsafeBytes { inBytes in
                    ivData.withUnsafeBytes { ivBytes in
                        keyData.withUnsafeBytes { keyPtr in
                            CCCrypt(
                                CCOperation(kCCEncrypt),
                                CCAlgorithm(kCCAlgorithmAES),
                                CCOptions(kCCOptionPKCS7Padding),
                                keyPtr.baseAddress,
                                keyData.count,
                                ivBytes.baseAddress,
                                inBytes.baseAddress,
                                jsonData.count,
                                outBytes.baseAddress,
                                bufferSize,
                                &outLength
                            )
                        }
                    }
                }
            }

            guard status == kCCSuccess else {
                throw PayloadCryptoError.cryptoFailure(status)
            }
            encrypted.count = outLength
            return (encrypted.base64EncodedString(), ivData.base64EncodedString())
        }
    }

    public static func decryptJSON(
        ciphertext: String,
        iv: String?,
        key: String,
        algorithm: EncryptionAlgorithm = .aesCbc
    ) throws -> [String: Any] {
        guard let cipherData = Data(base64Encoded: ciphertext) else {
            throw PayloadCryptoError.invalidBase64
        }
        let keyData = keyBytes(from: key)

        let plainData: Data
        switch algorithm {
        case .aesGcm:
            guard let iv, let nonceData = Data(base64Encoded: iv) ?? Optional(Data(iv.utf8)), nonceData.count == 12 else {
                throw PayloadCryptoError.invalidIV
            }
            guard cipherData.count >= 16 else {
                throw PayloadCryptoError.invalidBase64
            }
            let ct = cipherData.prefix(cipherData.count - 16)
            let tag = cipherData.suffix(16)
            let box = try AES.GCM.SealedBox(
                nonce: try AES.GCM.Nonce(data: nonceData),
                ciphertext: ct,
                tag: tag
            )
            plainData = try AES.GCM.open(box, using: SymmetricKey(data: keyData))

        case .aesCbc:
            let ivData: Data
            if let iv {
                if let b64 = Data(base64Encoded: iv), b64.count == kCCBlockSizeAES128 {
                    ivData = b64
                } else {
                    let utf8 = Data(iv.utf8)
                    guard utf8.count == kCCBlockSizeAES128 else {
                        throw PayloadCryptoError.invalidIV
                    }
                    ivData = utf8
                }
            } else {
                ivData = Data(repeating: 0, count: kCCBlockSizeAES128)
            }

            let bufferSize = cipherData.count + kCCBlockSizeAES128
            var decrypted = Data(count: bufferSize)
            var outLength: size_t = 0

            let status = decrypted.withUnsafeMutableBytes { outBytes in
                cipherData.withUnsafeBytes { inBytes in
                    ivData.withUnsafeBytes { ivBytes in
                        keyData.withUnsafeBytes { keyPtr in
                            CCCrypt(
                                CCOperation(kCCDecrypt),
                                CCAlgorithm(kCCAlgorithmAES),
                                CCOptions(kCCOptionPKCS7Padding),
                                keyPtr.baseAddress,
                                keyData.count,
                                ivBytes.baseAddress,
                                inBytes.baseAddress,
                                cipherData.count,
                                outBytes.baseAddress,
                                bufferSize,
                                &outLength
                            )
                        }
                    }
                }
            }

            guard status == kCCSuccess else {
                throw PayloadCryptoError.cryptoFailure(status)
            }
            decrypted.count = outLength
            plainData = decrypted
        }

        guard let obj = try JSONSerialization.jsonObject(with: plainData) as? [String: Any] else {
            throw PayloadCryptoError.invalidUTF8
        }
        return obj
    }
}
