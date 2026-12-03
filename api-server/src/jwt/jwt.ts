import jwt, { type JwtPayload } from "jsonwebtoken";
import { v4 as uuidv4 } from "uuid";
import { cfg } from "../config/config.js";

// Instead of adding stuff like jit, exp etc manually just extend JwtPayload.
interface Claims extends JwtPayload {
    userId: string;
}

// ATSCALE : We can tighten the jwt token signing by providing all the fields jwt.sign() takes.
function signToken(userId: string, ttl: number, JWT_SECRET: string): string {
    return jwt.sign(
        { userId },
        JWT_SECRET,
        {
            expiresIn: ttl,
            algorithm: "HS256",
            issuer: "api-server",
            jwtid: uuidv4(),
        }
    );
}

export const generateAccessToken = (userId: string, accessTTL: number): string => {
    return signToken(userId, accessTTL, cfg.auth.accessSecret);
};

export const generateRefreshToken = (userId: string, refreshTTL: number): string => {
    return signToken(userId, refreshTTL, cfg.auth.refreshSecret);
};

export const parseAccessToken = (tokenString: string): Claims => {
    const decoded = jwt.verify(tokenString, cfg.auth.accessSecret, {
        algorithms: ["HS256"],
        issuer: "api-server"
    });

    // decoded can be object or string. Throw error if it is a string
    if (typeof decoded === "string") {
        throw new Error("Invalid token payload");
    }

    return decoded as Claims;
};

export const parseRefreshToken = (tokenString: string): Claims => {
    const decoded = jwt.verify(tokenString, cfg.auth.refreshSecret, {
        algorithms: ["HS256"],
        issuer: "api-server",
    });

    // decoded can be object or string. Throw error if it is a string
    if (typeof decoded === "string") {
        throw new Error("Invalid token payload");
    }

    return decoded as Claims;
};
