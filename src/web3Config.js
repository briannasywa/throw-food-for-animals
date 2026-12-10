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

// ZooTossShop v2 di Base Sepolia (sejak 0.24.0; di-deploy 2026-12-05 dari contracts commit a499adc lewat MetaMask,
// owner 0x55F0…410b2D). Item 1 Power Boost & 2 Legendary Bait (dari constructor), 3–8 skin USDC (addItem; gameData.SKINS).
// Item baru: owner memanggil addItem(id, nama, harga 6 desimal, quantity), lalu efeknya ditambahkan di game.
export const SHOP_CONTRACT_ADDRESS = '0x4A5567Bf2F22D606bC319F882549a5F3209D4d16';

// Alamat toko lama yang tercantum sebelum 0.18.2. Keduanya tidak pernah berisi kontrak; save dari sebelum 0.16.0
// mungkin sudah mengkreditkan "pembelian" ke alamat ini secara langsung (gameState.applyWeb3Inventory).
export const LEGACY_SHOP_ADDRESSES = [
  '0x4f8bE5164D2Fe26a9Bf71d53f66d467d3e236f6D',
  '0xa87E23938fe797495B4Eb6475752e5055b871c56',
];

// Toko yang pernah live sebelum SHOP_CONTRACT_ADDRESS (mis. v1 setelah v2 di-deploy). Pembelian di sana tetap
// dibaca & dikreditkan (per kontrak, jadi tidak dobel); membeli selalu ke SHOP_CONTRACT_ADDRESS.
// v1 (0xC534…dd89, 2026-12-05, owner 0x7373…33B3): hanya Power Boost & Legendary Bait, tidak bisa menambah item.
export const PREVIOUS_SHOP_ADDRESSES = ['0xC534030255AD3EB0b57f4c3A8894721248b7dd89'];

// NFT Champion (sejak 0.22.0): kontrak ZooTossChampions di Base Sepolia (repo contracts, script/DeployChampions.s.sol).
// v2, live sejak 2026-12-10 (dipakai game sejak 0.36.0): gambar NFT = kartu hewan (public/nft/, lihat docs/battle.md).
// Owner 0x73739f36aEcd31399e13e462ABfF43CeC24D33B3, signer 0x2aD2708f03634563ED55344e8584020dbC75f713 (kuncinya = env
// Vercel NFT_SIGNER_KEY; bukan wallet owner/deployer): sama dengan v1, jadi kunci di Vercel tidak berubah.
// v2 menyalin token v1 (nomor, pemilik, data sama). v1 = 0x28B722c0E68Dd3bE03f7199C4d3434B404aE0356 (2026-12-05,
// gambar trofi on-chain); tokennya tetap ada di sana tetapi tidak dipakai game lagi.
// Kosong = tombol Mint NFT disembunyikan & server menolak voucher. Ganti signer: owner memanggil setSigner(alamat baru),
// lalu perbarui NFT_SIGNER_KEY.
export const NFT_CONTRACT_ADDRESS = '0x1Ca6e5556A0288Caf739297C74FC567015d9D540';
/**
 * Halaman NFT Champion untuk pemain (link "View on Blockscout" di Champions, sejak 0.36.1). Blockscout menampilkan
 * gambar NFT (kartunya). BaseScan menampilkan placeholder untuk NFT ini dan untuk 24 NFT lain yang diperiksa (Base
 * Sepolia & mainnet; PNG, WebP, SVG; 2026-12-10), jadi link NFT tidak ke sana; link transaksi tetap ke BaseScan.
 */
export const nftPageUrl = (tokenId, contract = NFT_CONTRACT_ADDRESS) =>
  `https://base-sepolia.blockscout.com/token/${contract}/instance/${tokenId}`;
export const NFT_ABI = [
  'function mint((address to, bytes32 animalKey, string animalId, string name, string rarity, string mutation, uint32 wins, uint64 deadline) c, bytes signature) external returns (uint256)',
  'function tokenOfAnimal(bytes32) external view returns (uint256)',
  'event ChampionMinted(uint256 indexed tokenId, address indexed to, bytes32 indexed animalKey, string animalId, string mutation, uint32 wins)',
];

// Label harga sebelum wallet terhubung. Harga yang dipakai saat membeli selalu dibaca dari kontrak (items(id)),
// jadi tetap benar kalau owner mengubahnya lewat setItemPrice.
export const SHOP_ITEM_DEFAULT_PRICES = { 1: '0.10', 2: '0.50' };

// Faucet testnet untuk pemain: USDC (Circle) dan ETH untuk gas di Base Sepolia.
// ETH: QuickNode (tanpa akun & tanpa saldo mainnet; faucet Alchemy butuh 0.001 ETH di mainnet).
export const FAUCETS = {
  usdc: 'https://faucet.circle.com/',
  eth: 'https://faucet.quicknode.com/base/sepolia',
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
  "function items(uint256) external view returns (string name, uint256 priceUsdc, uint256 quantity, bool active)",
  "function getPlayerInventory(address player) external view returns (uint256 powerBuff, uint256 legendaryBaits)",
  "function playerPowerBuffs(address) external view returns (uint256)",
  "function playerLegendaryBaits(address) external view returns (uint256)",
  "function usdc() external view returns (address)",
  "function purchasedUnits(address player, uint256 itemId) external view returns (uint256)",
  "event ItemPurchased(address indexed buyer, uint256 indexed itemId, string itemName, uint256 usdcPaid, uint256 timestamp)"
];
