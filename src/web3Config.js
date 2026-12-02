/**
 * Web3 Configuration for Base Sepolia Testnet (USDC Edition)
 * Chain ID: 84532 (0x14a34)
 */

export const BASE_SEPOLIA_CHAIN_ID = 84532;
export const BASE_SEPOLIA_CHAIN_ID_HEX = '0x14a34';

export const BASE_SEPOLIA_CONFIG = {
  chainId: BASE_SEPOLIA_CHAIN_ID_HEX,
  chainName: 'Base Sepolia Testnet',
  nativeCurrency: {
    name: 'ETH',
    symbol: 'ETH',
    decimals: 18,
  },
  rpcUrls: ['https://sepolia.base.org'],
  blockExplorerUrls: ['https://sepolia.basescan.org'],
};

// Official Circle USDC Contract on Base Sepolia
export const USDC_CONTRACT_ADDRESS = '0x036CbD53842c5426634e7929541eC2318f3dCF7e';

// Domain EIP-712 USDC di Base Sepolia (name() = "USDC", version() = "2"); dicek cocok dengan DOMAIN_SEPARATOR on-chain.
// Dipakai untuk tanda tangan ReceiveWithAuthorization (EIP-3009) saat membeli tanpa ETH.
export const USDC_EIP712_DOMAIN = { name: 'USDC', version: '2' };

// Relayer pembelian tanpa gas (Vercel Function api/relay-purchase.js): mengirim transaksi & membayar gas
export const RELAY_PURCHASE_URL = '/api/relay-purchase';

// Deployed ZooTossShop Contract on Base Sepolia (Valid Checksum)
export const SHOP_CONTRACT_ADDRESS = '0x4f8bE5164D2Fe26a9Bf71d53f66d467d3e236f6D';

// Label harga sebelum wallet terhubung. Harga yang dipakai saat membeli selalu dibaca dari kontrak (items(id)),
// jadi tetap benar kalau owner mengubahnya lewat setItemPrice.
export const SHOP_ITEM_DEFAULT_PRICES = { 1: '0.10', 2: '0.50' };

// Faucet testnet untuk pemain: cukup USDC (Circle). ETH untuk gas tidak perlu lagi (dibayar relayer).
export const FAUCETS = {
  usdc: 'https://faucet.circle.com/',
};

// Standard ERC20 ABI (for USDC approval & balance)
export const ERC20_ABI = [
  "function balanceOf(address owner) external view returns (uint256)",
  "function allowance(address owner, address spender) external view returns (uint256)",
  "function approve(address spender, uint256 amount) external returns (bool)",
  "function decimals() external view returns (uint8)"
];

// ZooTossShop ABI
export const SHOP_ABI = [
  "function buyItem(uint256 itemId) external",
  "function buyItemWithAuthorization(uint256 itemId, address buyer, (uint256 validAfter, uint256 validBefore, bytes32 salt, uint8 v, bytes32 r, bytes32 s) auth) external",
  "function authorizationNonce(uint256 itemId, bytes32 salt) external pure returns (bytes32)",
  "function items(uint256) external view returns (string name, uint256 priceUsdc, uint256 quantity, bool active)",
  "function getPlayerInventory(address player) external view returns (uint256 powerBuff, uint256 legendaryBaits)",
  "function playerPowerBuffs(address) external view returns (uint256)",
  "function playerLegendaryBaits(address) external view returns (uint256)",
  "function usdc() external view returns (address)",
  "event ItemPurchased(address indexed buyer, uint256 indexed itemId, string itemName, uint256 usdcPaid, uint256 timestamp)"
];
